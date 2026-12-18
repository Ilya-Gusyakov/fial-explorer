//! Plain-text extraction from `.docx` (Office Open XML) files.
//!
//! A docx is a ZIP archive; the readable text lives in `word/document.xml`.
//! This module carries a tiny ZIP reader (central directory walk + stored /
//! deflate entries via `flate2`) and a tag stripper that keeps paragraphs and
//! tabs, so the preview pane can show a document's text without a full Office
//! stack.

use std::io::Read;

const EOCD_SIGNATURE: u32 = 0x0605_4b50;
const CENTRAL_SIGNATURE: u32 = 0x0201_4b50;
const LOCAL_SIGNATURE: u32 = 0x0403_4b50;
const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;

fn u16_at(data: &[u8], at: usize) -> Option<u16> {
    let slice = data.get(at..at + 2)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn u32_at(data: &[u8], at: usize) -> Option<u32> {
    let slice = data.get(at..at + 4)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Reads one entry of a ZIP archive by name. `None` when the entry is absent.
fn zip_entry(data: &[u8], wanted: &str) -> Result<Option<Vec<u8>>, String> {
    // End of central directory: scan back over the (possibly empty) comment.
    let search_from = data.len().saturating_sub(65_557);
    let mut eocd = None;
    let mut at = data.len().saturating_sub(22);
    loop {
        if at < search_from {
            break;
        }
        if u32_at(data, at) == Some(EOCD_SIGNATURE) {
            eocd = Some(at);
            break;
        }
        if at == 0 {
            break;
        }
        at -= 1;
    }
    let eocd = eocd.ok_or_else(|| "not a zip archive".to_owned())?;
    let entries = u16_at(data, eocd + 10).ok_or_else(|| "truncated zip".to_owned())?;
    let mut offset = u32_at(data, eocd + 16).ok_or_else(|| "truncated zip".to_owned())? as usize;

    for _ in 0..entries {
        if u32_at(data, offset) != Some(CENTRAL_SIGNATURE) {
            return Err("corrupt zip central directory".to_owned());
        }
        let method = u16_at(data, offset + 10).ok_or_else(|| "truncated zip".to_owned())?;
        let compressed_size =
            u32_at(data, offset + 20).ok_or_else(|| "truncated zip".to_owned())? as usize;
        let name_len =
            u16_at(data, offset + 28).ok_or_else(|| "truncated zip".to_owned())? as usize;
        let extra_len =
            u16_at(data, offset + 30).ok_or_else(|| "truncated zip".to_owned())? as usize;
        let comment_len =
            u16_at(data, offset + 32).ok_or_else(|| "truncated zip".to_owned())? as usize;
        let local_offset =
            u32_at(data, offset + 42).ok_or_else(|| "truncated zip".to_owned())? as usize;
        let name_bytes = data
            .get(offset + 46..offset + 46 + name_len)
            .ok_or_else(|| "truncated zip".to_owned())?;
        let name = String::from_utf8_lossy(name_bytes);

        if name == wanted {
            if u32_at(data, local_offset) != Some(LOCAL_SIGNATURE) {
                return Err("corrupt zip local header".to_owned());
            }
            let local_name_len =
                u16_at(data, local_offset + 26).ok_or_else(|| "truncated zip".to_owned())? as usize;
            let local_extra_len =
                u16_at(data, local_offset + 28).ok_or_else(|| "truncated zip".to_owned())? as usize;
            let start = local_offset + 30 + local_name_len + local_extra_len;
            let compressed = data
                .get(start..start + compressed_size)
                .ok_or_else(|| "truncated zip entry".to_owned())?;

            let bytes = match method {
                0 => compressed.to_vec(),
                8 => {
                    let mut out = Vec::new();
                    let mut decoder = flate2::read::DeflateDecoder::new(compressed);
                    let mut limited = (&mut decoder).take(MAX_DOCUMENT_BYTES as u64);
                    limited
                        .read_to_end(&mut out)
                        .map_err(|err| format!("docx deflate: {err}"))?;
                    out
                }
                other => return Err(format!("unsupported zip method {other}")),
            };
            return Ok(Some(bytes));
        }

        offset += 46 + name_len + extra_len + comment_len;
    }
    Ok(None)
}

fn decode_entity(entity: &str) -> Option<char> {
    match entity {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        _ => {
            if let Some(hex) = entity
                .strip_prefix("#x")
                .or_else(|| entity.strip_prefix("#X"))
            {
                return char::from_u32(u32::from_str_radix(hex, 16).ok()?);
            }
            let decimal = entity.strip_prefix('#')?;
            char::from_u32(decimal.parse::<u32>().ok()?)
        }
    }
}

// ---------------------------------------------------------------------------
// Rich (paged) rendering: document.xml → small safe HTML fragment.
// ---------------------------------------------------------------------------

enum Token {
    Start(String, String),
    End(String),
    Empty(String, String),
    Text(String),
}

fn html_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

fn split_tag(body: &str) -> (String, String) {
    let trimmed = body.trim();
    match trimmed.find(char::is_whitespace) {
        Some(at) => (trimmed[..at].to_owned(), trimmed[at..].trim().to_owned()),
        None => (trimmed.to_owned(), String::new()),
    }
}

fn attr(attrs: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let start = attrs.find(&needle)? + needle.len();
    let rest = &attrs[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_owned())
}

fn tokenize(xml: &str) -> Vec<Token> {
    let bytes = xml.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    let mut text_start = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if i > text_start {
                tokens.push(Token::Text(unescape_entities(&xml[text_start..i])));
            }
            let Some(offset) = xml[i..].find('>') else {
                break;
            };
            let end = i + offset;
            let inner = &xml[i + 1..end];
            i = end + 1;
            text_start = i;
            if inner.starts_with('?') || inner.starts_with('!') {
                continue;
            }
            if let Some(name) = inner.strip_prefix('/') {
                tokens.push(Token::End(name.trim().to_owned()));
            } else if let Some(body) = inner.strip_suffix('/') {
                let (name, attrs) = split_tag(body);
                tokens.push(Token::Empty(name, attrs));
            } else {
                let (name, attrs) = split_tag(inner);
                tokens.push(Token::Start(name, attrs));
            }
        } else {
            i += 1;
        }
    }
    tokens
}

/// Decodes the XML entities found in text nodes.
fn unescape_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at + 1..];
        let Some(end) = rest.find(';') else {
            out.push('&');
            out.push_str(rest);
            return out;
        };
        let entity = &rest[..end];
        match decode_entity(entity) {
            Some(ch) => out.push(ch),
            None => {
                out.push('&');
                out.push_str(entity);
                out.push(';');
            }
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

fn heading_tag(style: &str) -> Option<&'static str> {
    let lower = style.to_ascii_lowercase();
    if lower == "title" || lower == "heading1" || lower == "heading 1" {
        Some("h1")
    } else if lower == "heading2" || lower == "heading 2" || lower == "subtitle" {
        Some("h2")
    } else if lower == "heading3" || lower == "heading 3" {
        Some("h3")
    } else if lower.starts_with("heading") {
        Some("h4")
    } else {
        None
    }
}

/// Renders `word/document.xml` as a small HTML fragment: headings, paragraphs,
/// bold/italic/underline runs, lists, tables and page breaks. Every text node
/// is escaped here, so the result is safe to inject into the preview.
pub fn xml_to_html(xml: &str) -> String {
    const MAX_HTML_BYTES: usize = 600_000;

    let mut out = String::new();
    let mut para = String::new();
    let mut run = String::new();
    let mut style = String::new();
    let mut list = false;
    let mut in_list = false;
    let mut bold = false;
    let mut italic = false;
    let mut underline = false;
    let mut in_rpr = false;
    let mut in_text = false;
    let mut page_break = false;

    for token in tokenize(xml) {
        if out.len() >= MAX_HTML_BYTES {
            break;
        }
        match token {
            Token::Start(name, attrs) => match name.as_str() {
                "w:p" => {
                    para.clear();
                    style.clear();
                    list = false;
                    bold = false;
                    italic = false;
                    underline = false;
                    page_break = false;
                }
                "w:pStyle" => {
                    if let Some(value) = attr(&attrs, "w:val") {
                        style = value;
                    }
                }
                "w:numPr" => list = true,
                "w:r" => {
                    run.clear();
                    bold = false;
                    italic = false;
                    underline = false;
                }
                "w:rPr" => in_rpr = true,
                "w:b" => {
                    if in_rpr {
                        bold = true;
                    }
                }
                "w:i" => {
                    if in_rpr {
                        italic = true;
                    }
                }
                "w:u" => {
                    if in_rpr {
                        underline = true;
                    }
                }
                "w:t" => in_text = true,
                "w:tbl" => {
                    if in_list {
                        out.push_str("</ul>");
                        in_list = false;
                    }
                    out.push_str("<table>");
                }
                "w:tr" => out.push_str("<tr>"),
                "w:tc" => out.push_str("<td>"),
                _ => {}
            },
            Token::Empty(name, attrs) => match name.as_str() {
                "w:pStyle" => {
                    if let Some(value) = attr(&attrs, "w:val") {
                        style = value;
                    }
                }
                "w:numPr" => list = true,
                "w:b" => {
                    if in_rpr {
                        bold = true;
                    }
                }
                "w:i" => {
                    if in_rpr {
                        italic = true;
                    }
                }
                "w:u" => {
                    if in_rpr {
                        underline = true;
                    }
                }
                "w:tab" => run.push('\t'),
                "w:br" | "w:cr" => {
                    if attr(&attrs, "w:type").as_deref() == Some("page") {
                        page_break = true;
                    } else {
                        run.push('\n');
                    }
                }
                _ => {}
            },
            Token::End(name) => match name.as_str() {
                "w:rPr" => in_rpr = false,
                "w:t" => in_text = false,
                "w:r" => {
                    if !run.is_empty() {
                        let mut piece = html_escape(&run).replace('\n', "<br>");
                        if underline {
                            piece = format!("<u>{piece}</u>");
                        }
                        if italic {
                            piece = format!("<i>{piece}</i>");
                        }
                        if bold {
                            piece = format!("<b>{piece}</b>");
                        }
                        para.push_str(&piece);
                        run.clear();
                    }
                }
                "w:p" => {
                    if list {
                        if !in_list {
                            out.push_str("<ul>");
                            in_list = true;
                        }
                        out.push_str("<li>");
                        out.push_str(&para);
                        out.push_str("</li>");
                    } else {
                        if in_list {
                            out.push_str("</ul>");
                            in_list = false;
                        }
                        if let Some(tag) = heading_tag(&style) {
                            out.push('<');
                            out.push_str(tag);
                            out.push('>');
                            out.push_str(&para);
                            out.push_str("</");
                            out.push_str(tag);
                            out.push('>');
                        } else if para.is_empty() {
                            out.push_str("<p class=\"docx-empty\"></p>");
                        } else {
                            out.push_str("<p>");
                            out.push_str(&para);
                            out.push_str("</p>");
                        }
                    }
                    if page_break {
                        out.push_str("<hr class=\"docx-pagebreak\">");
                        page_break = false;
                    }
                    para.clear();
                }
                "w:tc" => out.push_str("</td>"),
                "w:tr" => out.push_str("</tr>"),
                "w:tbl" => out.push_str("</table>"),
                _ => {}
            },
            Token::Text(text) => {
                if in_text {
                    run.push_str(&text);
                }
            }
        }
    }
    if in_list {
        out.push_str("</ul>");
    }
    out
}

/// Paged-preview markup of a `.docx` archive (see [`xml_to_html`]).
pub fn docx_html(data: &[u8]) -> Result<String, String> {
    let document = zip_entry(data, "word/document.xml")?
        .ok_or_else(|| "в документе нет word/document.xml".to_owned())?;
    let xml = String::from_utf8_lossy(&document);
    Ok(xml_to_html(&xml))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn build_zip(entries: &[(&str, u16, Vec<u8>)]) -> Vec<u8> {
        let mut out: Vec<u8> = Vec::new();
        let mut central: Vec<u8> = Vec::new();
        for (name, method, payload) in entries {
            let local_offset = out.len() as u32;
            out.extend_from_slice(&LOCAL_SIGNATURE.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u32.to_le_bytes());
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(payload);

            central.extend_from_slice(&CENTRAL_SIGNATURE.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&method.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            central.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&local_offset.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let cd_offset = out.len() as u32;
        let cd_size = central.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&EOCD_SIGNATURE.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    const DOC: &str = r#"<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:t xml:space="preserve"> world</w:t></w:r></w:p><w:p><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>end</w:t></w:r></w:p></w:body></w:document>"#;

    #[test]
    fn renders_html_from_a_stored_docx() {
        let zip = build_zip(&[("word/document.xml", 0, DOC.as_bytes().to_vec())]);
        let html = docx_html(&zip).expect("docx html");
        assert_eq!(html, "<p>Hello world</p><p>A &amp; B\tend</p>");
    }

    #[test]
    fn renders_html_from_a_deflated_docx() {
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(DOC.as_bytes()).unwrap();
        let compressed = encoder.finish().unwrap();
        let zip = build_zip(&[("word/document.xml", 8, compressed)]);
        assert_eq!(
            docx_html(&zip).unwrap(),
            "<p>Hello world</p><p>A &amp; B\tend</p>"
        );
    }

    #[test]
    fn skips_other_entries_and_reports_missing_document() {
        let zip = build_zip(&[("docProps/core.xml", 0, b"<x/>".to_vec())]);
        assert!(docx_html(&zip).is_err());
    }

    #[test]
    fn rejects_garbage() {
        assert!(docx_html(b"not a zip").is_err());
    }

    #[test]
    fn unescape_entities_handles_named_and_numeric_refs() {
        assert_eq!(unescape_entities("&lt;tag&gt; &#x41; &#66;"), "<tag> A B");
    }

    #[test]
    fn html_keeps_headings_paragraphs_and_formatting() {
        let xml = r#"<w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>
            <w:p><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>Bold italic</w:t></w:r><w:r><w:t xml:space="preserve"> plain</w:t></w:r></w:p>
        </w:body>"#;
        let html = xml_to_html(xml);
        assert_eq!(html, "<h1>Title</h1><p><b><i>Bold italic</i></b> plain</p>");
    }

    #[test]
    fn html_escapes_text_and_makes_lists_tables_and_page_breaks() {
        let xml = r#"<w:body>
            <w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>one &amp; two</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>&lt;b&gt;</w:t></w:r></w:p>
            <w:p><w:r><w:t>after</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:p><w:r><w:br w:type="page"/><w:t>next</w:t></w:r></w:p>
        </w:body>"#;
        let html = xml_to_html(xml);
        assert!(
            html.contains("<ul><li>one &amp; two</li><li>&lt;b&gt;</li></ul>"),
            "{html}"
        );
        assert!(html.contains("<p>after</p>"), "{html}");
        assert!(
            html.contains("<table><tr><td><p>cell</p></td></tr></table>"),
            "{html}"
        );
        assert!(
            html.contains("<p>next</p><hr class=\"docx-pagebreak\">"),
            "{html}"
        );
    }

    #[test]
    fn docx_html_renders_a_zipped_document() {
        let zip = build_zip(&[("word/document.xml", 0, DOC.as_bytes().to_vec())]);
        let html = docx_html(&zip).unwrap();
        assert_eq!(html, "<p>Hello world</p><p>A &amp; B\tend</p>");
    }
}
