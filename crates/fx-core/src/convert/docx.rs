//! `.docx` (Office Open XML): plain text and paged HTML extraction.
//!
//! A docx is a ZIP archive; the readable text lives in `word/document.xml`.
//! This module carries a tiny ZIP reader (central directory walk + stored /
//! deflate entries via `flate2`) and a tag stripper that keeps paragraphs and
//! tabs, so the preview pane and the Alt-drag converter can show a document's
//! text without a full Office stack.

use std::io::Read;

use super::text::{unescape_entities, wrap_html};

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

/// Standalone HTML document for a converted `.docx` file: the same markup the
/// preview shows, wrapped in a minimal UTF-8 page.
pub fn document_html(data: &[u8]) -> Result<String, String> {
    let fragment = docx_html(data)?;
    Ok(wrap_html(&fragment))
}

/// One styled text run of a paragraph.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
}

/// A block of a `.docx` document in reading order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocBlock {
    /// A paragraph or heading (`heading` 1..=4, 0 for body text); tables come
    /// out as paragraphs whose cells are joined with ` | `.
    Paragraph {
        heading: u8,
        list: bool,
        runs: Vec<DocRun>,
    },
    /// Explicit page break (`<w:br w:type="page"/>`).
    PageBreak,
}

/// Extracts paragraphs, headings, lists, simple tables and page breaks from
/// `word/document.xml`; the layout source of `docx → pdf`.
pub fn docx_blocks(data: &[u8]) -> Result<Vec<DocBlock>, String> {
    let document = zip_entry(data, "word/document.xml")?
        .ok_or_else(|| "в документе нет word/document.xml".to_owned())?;
    let xml = String::from_utf8_lossy(&document);
    Ok(xml_to_blocks(&xml))
}

fn heading_level(style: &str) -> u8 {
    match style.to_ascii_lowercase().as_str() {
        "title" | "heading1" | "heading 1" => 1,
        "heading2" | "heading 2" | "subtitle" => 2,
        "heading3" | "heading 3" => 3,
        lower if lower.starts_with("heading") => 4,
        _ => 0,
    }
}

fn push_run(runs: &mut Vec<DocRun>, text: &mut String, bold: bool, italic: bool) {
    if text.is_empty() {
        return;
    }
    let value = std::mem::take(text);
    if let Some(last) = runs.last_mut()
        && last.bold == bold
        && last.italic == italic
    {
        last.text.push_str(&value);
    } else {
        runs.push(DocRun {
            text: value,
            bold,
            italic,
        });
    }
}

fn xml_to_blocks(xml: &str) -> Vec<DocBlock> {
    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut runs: Vec<DocRun> = Vec::new();
    let mut run_text = String::new();
    let mut heading = 0u8;
    let mut list = false;
    let mut bold = false;
    let mut italic = false;
    let mut in_rpr = false;
    let mut in_text = false;
    let mut suppress_empty = false;
    let mut table_depth = 0usize;
    let mut row_runs: Vec<DocRun> = Vec::new();
    let mut cells_in_row = 0usize;
    let mut cell_paragraphs = 0usize;

    for token in tokenize(xml) {
        match token {
            Token::Start(name, attrs) => match name.as_str() {
                "w:tbl" => {
                    if !runs.is_empty() {
                        blocks.push(DocBlock::Paragraph {
                            heading,
                            list,
                            runs: std::mem::take(&mut runs),
                        });
                    }
                    heading = 0;
                    list = false;
                    table_depth += 1;
                }
                "w:tr" if table_depth > 0 => {
                    row_runs.clear();
                    cells_in_row = 0;
                }
                "w:tc" if table_depth > 0 => {
                    if cells_in_row > 0 {
                        row_runs.push(DocRun {
                            text: "  |  ".to_owned(),
                            bold: false,
                            italic: false,
                        });
                    }
                    cells_in_row += 1;
                    cell_paragraphs = 0;
                }
                "w:p" => {
                    heading = 0;
                    list = false;
                    bold = false;
                    italic = false;
                    if table_depth > 0 {
                        if cell_paragraphs > 0 {
                            row_runs.push(DocRun {
                                text: " ".to_owned(),
                                bold: false,
                                italic: false,
                            });
                        }
                        cell_paragraphs += 1;
                    }
                }
                "w:pStyle" => {
                    if let Some(value) = attr(&attrs, "w:val") {
                        heading = heading_level(&value);
                    }
                }
                "w:numPr" => list = true,
                "w:r" => {
                    run_text.clear();
                    bold = false;
                    italic = false;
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
                "w:t" => in_text = true,
                _ => {}
            },
            Token::Empty(name, attrs) => match name.as_str() {
                "w:pStyle" => {
                    if let Some(value) = attr(&attrs, "w:val") {
                        heading = heading_level(&value);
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
                "w:tab" => run_text.push('\t'),
                "w:br" | "w:cr" => {
                    if attr(&attrs, "w:type").as_deref() == Some("page") && table_depth == 0 {
                        // Close the paragraph piece before the break, emit the
                        // break, and let the rest of the paragraph continue as
                        // a fresh paragraph on the next page.
                        push_run(&mut runs, &mut run_text, bold, italic);
                        if !runs.is_empty() || heading != 0 || list {
                            blocks.push(DocBlock::Paragraph {
                                heading,
                                list,
                                runs: std::mem::take(&mut runs),
                            });
                            heading = 0;
                            list = false;
                        }
                        suppress_empty = true;
                        blocks.push(DocBlock::PageBreak);
                    } else {
                        run_text.push('\n');
                    }
                }
                _ => {}
            },
            Token::End(name) => match name.as_str() {
                "w:rPr" => in_rpr = false,
                "w:t" => in_text = false,
                "w:r" => {
                    if table_depth > 0 {
                        push_run(&mut row_runs, &mut run_text, bold, italic);
                    } else {
                        push_run(&mut runs, &mut run_text, bold, italic);
                    }
                }
                "w:p" => {
                    if table_depth > 0 {
                        continue;
                    }
                    push_run(&mut runs, &mut run_text, bold, italic);
                    if runs.is_empty() && suppress_empty {
                        // The paragraph held only the page break.
                    } else {
                        blocks.push(DocBlock::Paragraph {
                            heading,
                            list,
                            runs: std::mem::take(&mut runs),
                        });
                    }
                    suppress_empty = false;
                    heading = 0;
                    list = false;
                }
                "w:tr" if table_depth > 0 => {
                    if !row_runs.is_empty() {
                        blocks.push(DocBlock::Paragraph {
                            heading: 0,
                            list: false,
                            runs: std::mem::take(&mut row_runs),
                        });
                    }
                }
                "w:tbl" => table_depth = table_depth.saturating_sub(1),
                _ => {}
            },
            Token::Text(text) => {
                if in_text {
                    run_text.push_str(&text);
                }
            }
        }
    }
    if !runs.is_empty() {
        blocks.push(DocBlock::Paragraph {
            heading,
            list,
            runs,
        });
    }
    blocks
}

#[cfg(test)]
pub(crate) fn build_zip(entries: &[(&str, u16, Vec<u8>)]) -> Vec<u8> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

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

    #[test]
    fn blocks_keep_headings_runs_lists_breaks_and_tables() {
        let xml = r#"<w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Заголовок</w:t></w:r></w:p>
            <w:p><w:r><w:t>обычный </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>жирный</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t> курсив</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>пункт</w:t></w:r></w:p>
            <w:p><w:r><w:t>до</w:t><w:br w:type="page"/><w:t>после</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>"#;
        let blocks = xml_to_blocks(xml);
        assert_eq!(
            blocks[0],
            DocBlock::Paragraph {
                heading: 1,
                list: false,
                runs: vec![DocRun {
                    text: "Заголовок".to_owned(),
                    bold: false,
                    italic: false
                }],
            }
        );
        let DocBlock::Paragraph {
            heading: 0, runs, ..
        } = &blocks[1]
        else {
            panic!("expected paragraph, got {:?}", blocks[1]);
        };
        assert_eq!(
            runs,
            &vec![
                DocRun {
                    text: "обычный ".to_owned(),
                    bold: false,
                    italic: false
                },
                DocRun {
                    text: "жирный".to_owned(),
                    bold: true,
                    italic: false
                },
                DocRun {
                    text: " курсив".to_owned(),
                    bold: false,
                    italic: true
                },
            ]
        );
        assert!(matches!(&blocks[2], DocBlock::Paragraph { list: true, .. }));
        assert_eq!(
            blocks[3],
            DocBlock::Paragraph {
                heading: 0,
                list: false,
                runs: vec![DocRun {
                    text: "до".to_owned(),
                    bold: false,
                    italic: false
                }]
            }
        );
        assert_eq!(blocks[4], DocBlock::PageBreak);
        let DocBlock::Paragraph {
            heading: 0, runs, ..
        } = &blocks[5]
        else {
            panic!("expected paragraph, got {:?}", blocks[5]);
        };
        assert_eq!(runs[0].text, "после");
        let DocBlock::Paragraph { runs, .. } = &blocks[6] else {
            panic!("expected table row paragraph, got {:?}", blocks[6]);
        };
        let row: String = runs.iter().map(|run| run.text.as_str()).collect();
        assert_eq!(row, "a  |  b");
    }

    #[test]
    fn table_cell_paragraphs_are_joined_with_a_space() {
        let xml = r#"<w:tbl><w:tr><w:tc><w:p><w:r><w:t>one</w:t></w:r></w:p><w:p><w:r><w:t>two</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"#;
        let blocks = xml_to_blocks(xml);
        let DocBlock::Paragraph { runs, .. } = &blocks[0] else {
            panic!("expected table row");
        };
        let cell: String = runs.iter().map(|run| run.text.as_str()).collect();
        assert_eq!(cell, "one two");
    }
}
