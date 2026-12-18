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
const MAX_TEXT_CHARS: usize = 200_000;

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

/// Strips XML tags, keeping paragraph breaks, tabs and decoded entities.
pub fn xml_to_text(xml: &str) -> String {
    let mut out = String::new();
    let mut chars = xml.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' {
            let mut tag = String::new();
            for inner in chars.by_ref() {
                if inner == '>' {
                    break;
                }
                tag.push(inner);
            }
            let name = tag
                .trim_start_matches('/')
                .split_whitespace()
                .next()
                .unwrap_or("");
            if name == "w:p" && tag.starts_with('/') {
                out.push('\n');
            } else if name == "w:tab" || name == "w:tab/" {
                out.push('\t');
            } else if name == "w:br" || name == "w:br/" || name == "w:cr" {
                out.push('\n');
            }
        } else if ch == '&' {
            let mut entity = String::new();
            let mut closed = false;
            while let Some(&next) = chars.peek() {
                chars.next();
                if next == ';' {
                    closed = true;
                    break;
                }
                if entity.len() > 10 {
                    break;
                }
                entity.push(next);
            }
            if closed {
                if let Some(decoded) = decode_entity(&entity) {
                    out.push(decoded);
                } else {
                    out.push('&');
                    out.push_str(&entity);
                    out.push(';');
                }
            }
        } else {
            out.push(ch);
        }
        if out.chars().count() >= MAX_TEXT_CHARS {
            break;
        }
    }

    // Trim each line's ends and collapse runs of blank lines.
    let mut lines: Vec<String> = out.split('\n').map(|line| line.trim().to_owned()).collect();
    while lines.last().is_some_and(|line| line.is_empty()) {
        lines.pop();
    }
    let mut text = String::new();
    let mut blank = false;
    for line in lines {
        if line.is_empty() {
            if blank {
                continue;
            }
            blank = true;
        } else {
            blank = false;
        }
        text.push_str(&line);
        text.push('\n');
    }
    while text.ends_with('\n') {
        text.pop();
    }
    text
}

/// Plain text of a `.docx` archive.
pub fn docx_text(data: &[u8]) -> Result<String, String> {
    let document = zip_entry(data, "word/document.xml")?
        .ok_or_else(|| "в документе нет word/document.xml".to_owned())?;
    let xml = String::from_utf8_lossy(&document);
    Ok(xml_to_text(&xml))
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
    fn extracts_text_from_a_stored_docx() {
        let zip = build_zip(&[("word/document.xml", 0, DOC.as_bytes().to_vec())]);
        let text = docx_text(&zip).expect("docx text");
        assert_eq!(text, "Hello world\nA & B\tend");
    }

    #[test]
    fn extracts_text_from_a_deflated_docx() {
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(DOC.as_bytes()).unwrap();
        let compressed = encoder.finish().unwrap();
        let zip = build_zip(&[("word/document.xml", 8, compressed)]);
        assert_eq!(docx_text(&zip).unwrap(), "Hello world\nA & B\tend");
    }

    #[test]
    fn skips_other_entries_and_reports_missing_document() {
        let zip = build_zip(&[("docProps/core.xml", 0, b"<x/>".to_vec())]);
        assert!(docx_text(&zip).is_err());
    }

    #[test]
    fn rejects_garbage() {
        assert!(docx_text(b"not a zip").is_err());
    }

    #[test]
    fn xml_to_text_handles_entities_and_numeric_refs() {
        let text = xml_to_text("<w:p><w:t>&lt;tag&gt; &#x41; &#66;</w:t></w:p>");
        assert_eq!(text, "<tag> A B");
    }
}
