//! Text and data converters: Markdown → HTML, HTML → plain text, and the
//! CSV / TSV / JSON table family. Everything works on bytes and stays
//! deterministic so routes like `docx → html → txt` can chain in memory.

use pulldown_cmark::{Options, Parser, html};
use serde_json::Value;

/// Minimal standalone HTML page around a body fragment.
pub(crate) fn wrap_html(fragment: &str) -> String {
    format!(
        "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n</head>\n<body>\n{fragment}\n</body>\n</html>\n"
    )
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

/// Decodes the named and numeric XML/HTML entities found in text nodes.
pub(crate) fn unescape_entities(text: &str) -> String {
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

/// Markdown → standalone HTML page (tables, strikethrough and task lists on).
pub(crate) fn markdown_to_html(input: &[u8]) -> Result<Vec<u8>, String> {
    let text = String::from_utf8_lossy(input);
    // Windows editors often save Markdown with a UTF-8 BOM; left in place it
    // hides the first heading (`\u{feff}# Title` is not a heading).
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    let parser = Parser::new_ext(text, options);
    let mut body = String::new();
    html::push_html(&mut body, parser);
    Ok(wrap_html(&body).into_bytes())
}

/// Strips HTML markup to readable plain text: block elements become line
/// breaks, headings get a blank line, list items become `- `, table cells are
/// tab-separated, `<br>` breaks the line and entities are decoded. Scripts,
/// styles and comments are dropped.
pub(crate) fn html_to_text(input: &[u8]) -> Result<Vec<u8>, String> {
    let source = String::from_utf8_lossy(input);
    let source = source.strip_prefix('\u{feff}').unwrap_or(&source);
    let mut out = String::new();
    let mut rest = source;
    let mut pre = false;

    while let Some(lt) = rest.find('<') {
        let text = &rest[..lt];
        if !text.is_empty() {
            push_text(&mut out, &unescape_entities(text), pre);
        }
        let tail = &rest[lt..];
        if tail.starts_with("<!--") {
            match tail.find("-->") {
                Some(end) => {
                    rest = &tail[end + 3..];
                    continue;
                }
                None => {
                    rest = "";
                    break;
                }
            }
        }
        if tail.starts_with("<!") || tail.starts_with("<?") {
            match tail.find('>') {
                Some(end) => {
                    rest = &tail[end + 1..];
                    continue;
                }
                None => {
                    rest = "";
                    break;
                }
            }
        }
        let Some(gt) = tail.find('>') else {
            // A stray '<' is just text.
            push_text(&mut out, "<", pre);
            rest = &tail[1..];
            continue;
        };
        let inner = &tail[1..gt];
        rest = &tail[gt + 1..];
        let closing = inner.starts_with('/');
        let body = if closing { &inner[1..] } else { inner };
        let name = body
            .split(|ch: char| ch.is_whitespace() || ch == '/')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if !closing && (name == "script" || name == "style") {
            let close = format!("</{name}");
            let lower = rest.to_ascii_lowercase();
            if let Some(position) = lower.find(&close) {
                let after = &rest[position..];
                rest = match after.find('>') {
                    Some(end) => &after[end + 1..],
                    None => "",
                };
            } else {
                rest = "";
            }
            continue;
        }
        match name.as_str() {
            "br" => out.push('\n'),
            "p" | "div" | "section" | "article" | "header" | "footer" | "main" | "aside"
            | "nav" | "blockquote" | "figure" | "figcaption" | "dl" | "dt" | "dd" | "ul" | "ol"
            | "table" | "thead" | "tbody" | "tfoot" | "tr" | "pre" => {
                if name == "pre" {
                    pre = !closing;
                }
                ensure_newline(&mut out, false);
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "hr" => ensure_newline(&mut out, true),
            "li" => {
                ensure_newline(&mut out, false);
                if !closing {
                    out.push_str("- ");
                }
            }
            "td" | "th" if closing => out.push('\t'),
            "td" | "th" => {}
            _ => {}
        }
    }
    if !rest.is_empty() {
        push_text(&mut out, &unescape_entities(rest), pre);
    }
    Ok(normalize_text(&out).into_bytes())
}

fn ensure_newline(out: &mut String, blank: bool) {
    if out.is_empty() {
        return;
    }
    while out.ends_with(' ') || out.ends_with('\t') {
        out.pop();
    }
    if !out.ends_with('\n') {
        out.push('\n');
    }
    if blank && !out.ends_with("\n\n") {
        out.push('\n');
    }
}

fn push_text(out: &mut String, text: &str, pre: bool) {
    if pre {
        out.push_str(text);
        return;
    }
    let mut pending_space = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            pending_space = true;
            continue;
        }
        if pending_space {
            if !out.is_empty() && !out.ends_with(['\n', ' ', '\t']) {
                out.push(' ');
            }
            pending_space = false;
        }
        out.push(ch);
    }
    if pending_space && !out.is_empty() && !out.ends_with(['\n', ' ', '\t']) {
        out.push(' ');
    }
}

/// Trims line ends, collapses runs of blank lines and ends with one newline.
fn normalize_text(text: &str) -> String {
    let mut lines: Vec<&str> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim_end();
        if line.is_empty() && lines.last().is_none_or(|last| last.is_empty()) {
            continue;
        }
        lines.push(line);
    }
    while lines.first().is_some_and(|line| line.is_empty()) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|line| line.is_empty()) {
        lines.pop();
    }
    let mut out = lines.join("\n");
    if !out.is_empty() {
        out.push('\n');
    }
    out
}

// ---------------------------------------------------------------------------
// Delimited tables: CSV, TSV and JSON arrays of objects.
// ---------------------------------------------------------------------------

/// Parses RFC 4180-style delimited text (quoted fields, doubled quotes,
/// newlines inside quotes, CRLF or LF, optional UTF-8 BOM) into rows. Blank
/// lines are skipped.
pub(crate) fn parse_delimited(text: &str, delimiter: char) -> Result<Vec<Vec<String>>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut at_field_start = true;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        if ch == '"' && at_field_start {
            in_quotes = true;
            at_field_start = false;
            continue;
        }
        if ch == delimiter {
            row.push(std::mem::take(&mut field));
            at_field_start = true;
            continue;
        }
        if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
            at_field_start = true;
            continue;
        }
        field.push(ch);
        at_field_start = false;
    }
    if in_quotes {
        return Err("незакрытая кавычка в таблице".to_owned());
    }
    if !field.is_empty() || !row.is_empty() || !at_field_start {
        row.push(field);
        rows.push(row);
    }
    rows.retain(|cells| !(cells.len() == 1 && cells[0].is_empty()));
    Ok(rows)
}

/// Serialises rows back to delimited text, quoting fields that contain the
/// delimiter, quotes, line breaks or edge whitespace.
pub(crate) fn serialize_delimited(rows: &[Vec<String>], delimiter: char) -> String {
    let mut out = String::new();
    for row in rows {
        for (index, field) in row.iter().enumerate() {
            if index > 0 {
                out.push(delimiter);
            }
            let quote = field.contains(delimiter)
                || field.contains('"')
                || field.contains('\n')
                || field.contains('\r')
                || field.starts_with(' ')
                || field.ends_with(' ');
            if quote {
                out.push('"');
                for ch in field.chars() {
                    if ch == '"' {
                        out.push('"');
                    }
                    out.push(ch);
                }
                out.push('"');
            } else {
                out.push_str(field);
            }
        }
        out.push('\n');
    }
    out
}

/// CSV ↔ TSV: re-serialises every row with the other delimiter.
pub(crate) fn convert_delimited(input: &[u8], from: char, to: char) -> Result<Vec<u8>, String> {
    let text = String::from_utf8_lossy(input);
    let rows = parse_delimited(&text, from)?;
    Ok(serialize_delimited(&rows, to).into_bytes())
}

/// CSV (or TSV) → JSON array of objects: the first row names the keys, every
/// later row becomes one object with string values (missing cells are `""`).
pub(crate) fn csv_to_json(input: &[u8], delimiter: char) -> Result<Vec<u8>, String> {
    let text = String::from_utf8_lossy(input);
    let rows = parse_delimited(&text, delimiter)?;
    let Some(header) = rows.first() else {
        return Ok(b"[]\n".to_vec());
    };
    if rows.len() < 2 {
        return Ok(b"[]\n".to_vec());
    }
    let mut out = String::from("[\n");
    for (row_index, row) in rows.iter().skip(1).enumerate() {
        if row_index > 0 {
            out.push_str(",\n");
        }
        out.push_str("  {");
        for (column, key) in header.iter().enumerate() {
            if column > 0 {
                out.push_str(", ");
            }
            let value = row.get(column).map(String::as_str).unwrap_or("");
            out.push_str(&json_string(key));
            out.push_str(": ");
            out.push_str(&json_string(value));
        }
        out.push('}');
    }
    out.push_str("\n]\n");
    Ok(out.into_bytes())
}

/// JSON → CSV: an array of objects becomes a table whose columns are the
/// union of the objects' keys in first-seen order. Strings stay as-is,
/// numbers and `true`/`false` print literally, `null` becomes `""` and nested
/// values are written as compact JSON.
pub(crate) fn json_to_csv(input: &[u8], delimiter: char) -> Result<Vec<u8>, String> {
    let value: Value =
        serde_json::from_slice(input).map_err(|err| format!("не удалось разобрать JSON: {err}"))?;
    let items = value
        .as_array()
        .ok_or_else(|| "ожидается массив объектов".to_owned())?;
    let mut keys: Vec<String> = Vec::new();
    for item in items {
        let object = item
            .as_object()
            .ok_or_else(|| "элементы массива должны быть объектами".to_owned())?;
        for key in object.keys() {
            if !keys.contains(key) {
                keys.push(key.clone());
            }
        }
    }
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    let mut rows: Vec<Vec<String>> = Vec::with_capacity(items.len() + 1);
    rows.push(keys.clone());
    for item in items {
        let object = item.as_object().expect("checked above");
        rows.push(
            keys.iter()
                .map(|key| match object.get(key) {
                    Some(Value::Null) | None => String::new(),
                    Some(Value::String(text)) => text.clone(),
                    Some(other) => other.to_string(),
                })
                .collect(),
        );
    }
    Ok(serialize_delimited(&rows, delimiter).into_bytes())
}

fn json_string(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(bytes: Vec<u8>) -> String {
        String::from_utf8(bytes).unwrap()
    }

    #[test]
    fn markdown_renders_a_standalone_html_page() {
        let html = text_of(markdown_to_html(b"# Title\n\nSome **bold** text\n").unwrap());
        assert!(html.starts_with("<!doctype html>"), "{html}");
        assert!(html.contains("<h1>Title</h1>"), "{html}");
        assert!(html.contains("<strong>bold</strong>"), "{html}");
        assert!(html.contains("<meta charset=\"utf-8\">"), "{html}");
    }

    #[test]
    fn markdown_tables_and_strikethrough_work() {
        let html =
            text_of(markdown_to_html(b"| a | b |\n|---|---|\n| 1 | 2 |\n\n~~old~~\n").unwrap());
        assert!(html.contains("<table>"), "{html}");
        assert!(html.contains("<del>old</del>"), "{html}");
    }

    #[test]
    fn html_to_text_keeps_paragraphs_breaks_and_entities() {
        let out = text_of(
            html_to_text(b"<p>Hello <b>world</b></p><p>A &amp; B<br>next &lt;x&gt;</p>").unwrap(),
        );
        assert_eq!(out, "Hello world\nA & B\nnext <x>\n");
    }

    #[test]
    fn html_to_text_makes_lists_headings_tables_and_drops_scripts() {
        let html = br#"<h1>Title</h1><p>intro</p>
            <ul><li>one</li><li>two</li></ul>
            <script>alert("x")</script><style>.a{}</style>
            <table><tr><td>a</td><td>b</td></tr></table>
            <p>&nbsp; spaced   text</p>"#;
        let out = text_of(html_to_text(html).unwrap());
        assert_eq!(out, "Title\n\nintro\n- one\n- two\na\tb\nspaced text\n");
    }

    #[test]
    fn markdown_with_a_utf8_bom_still_parses_the_first_heading() {
        let mut input = vec![0xef, 0xbb, 0xbf];
        input.extend_from_slice(b"# Title\n\nbody\n");
        let html = text_of(markdown_to_html(&input).unwrap());
        assert!(html.contains("<h1>Title</h1>"), "{html}");
        assert!(!html.contains('\u{feff}'), "{html}");
    }

    #[test]
    fn html_to_text_drops_a_leading_bom() {
        let mut input = vec![0xef, 0xbb, 0xbf];
        input.extend_from_slice(b"<p>x</p>");
        assert_eq!(text_of(html_to_text(&input).unwrap()), "x\n");
    }

    #[test]
    fn html_to_text_collapses_blank_runs_and_keeps_pre_verbatim() {
        let out = text_of(html_to_text(b"<pre>a   b\n  c</pre><p>x</p><p></p><p></p>").unwrap());
        assert_eq!(out, "a   b\n  c\nx\n");
    }

    #[test]
    fn csv_to_tsv_round_trips_quoted_fields() {
        let csv = b"name,note\n\"Smith, John\",\"line1\nline2 \"\"q\"\"\"\n";
        let tsv = text_of(convert_delimited(csv, ',', '\t').unwrap());
        assert_eq!(tsv, "name\tnote\nSmith, John\t\"line1\nline2 \"\"q\"\"\"\n");
        let back = text_of(convert_delimited(tsv.as_bytes(), '\t', ',').unwrap());
        assert_eq!(back, String::from_utf8_lossy(csv));
    }

    #[test]
    fn csv_parser_handles_bom_crlf_and_rejects_unclosed_quotes() {
        let rows = parse_delimited("\u{feff}a,b\r\n1,2\r\n", ',').unwrap();
        assert_eq!(rows, vec![vec!["a", "b"], vec!["1", "2"]]);
        assert!(
            parse_delimited("\"a,b\n1,2", ',')
                .unwrap_err()
                .contains("кавычка")
        );
    }

    #[test]
    fn csv_to_json_uses_the_header_as_keys() {
        let csv = b"id,name\n1,\"A \"\"quoted\"\"\"\n2,\n";
        let json = text_of(csv_to_json(csv, ',').unwrap());
        assert_eq!(
            json,
            "[\n  {\"id\": \"1\", \"name\": \"A \\\"quoted\\\"\"},\n  {\"id\": \"2\", \"name\": \"\"}\n]\n"
        );
        let parsed: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed[0]["name"], "A \"quoted\"");
    }

    #[test]
    fn csv_to_json_handles_empty_inputs() {
        assert_eq!(text_of(csv_to_json(b"", ',').unwrap()), "[]\n");
        assert_eq!(text_of(csv_to_json(b"a,b\n", ',').unwrap()), "[]\n");
    }

    #[test]
    fn json_to_csv_unions_keys_in_first_seen_order() {
        let json = br#"[{"b":"2","a":"1"},{"b":"3","c":"4"}]"#;
        let csv = text_of(json_to_csv(json, ',').unwrap());
        assert_eq!(csv, "b,a,c\n2,1,\n3,,4\n");
    }

    #[test]
    fn json_to_csv_formats_scalars_and_nested_values() {
        let json = br#"[{"n":1,"ok":true,"z":null,"o":{"k":[1,2]},"s":"a,b"}]"#;
        let csv = text_of(json_to_csv(json, ',').unwrap());
        assert_eq!(csv, "n,ok,z,o,s\n1,true,,\"{\"\"k\"\":[1,2]}\",\"a,b\"\n");
    }

    #[test]
    fn json_to_csv_rejects_other_shapes() {
        assert!(
            json_to_csv(br#"{"a":1}"#, ',')
                .unwrap_err()
                .contains("массив")
        );
        assert!(
            json_to_csv(b"[1,2]", ',')
                .unwrap_err()
                .contains("объектами")
        );
        assert!(json_to_csv(b"not json", ',').unwrap_err().contains("JSON"));
        assert_eq!(json_to_csv(b"[]", ',').unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn tsv_to_json_via_csv_delimiter() {
        let tsv = b"a\tb\n1\t2\n";
        let csv = text_of(convert_delimited(tsv, '\t', ',').unwrap());
        let json = text_of(csv_to_json(csv.as_bytes(), ',').unwrap());
        assert_eq!(json, "[\n  {\"a\": \"1\", \"b\": \"2\"}\n]\n");
    }
}
