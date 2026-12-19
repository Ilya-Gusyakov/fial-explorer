//! Spreadsheet converters: CSV/TSV → XLSX (rust_xlsxwriter) and
//! XLSX / XLSM / XLSB / XLS / ODS → CSV of the first worksheet (calamine).

use std::io::Cursor;

use calamine::{Data, Reader, open_workbook_auto_from_rs};
use rust_xlsxwriter::{Format, Workbook};

use super::text::{parse_delimited, serialize_delimited};

/// CSV or TSV (given its delimiter) → XLSX workbook with one sheet: the
/// header row is bold and numeric cells become real spreadsheet numbers.
pub(crate) fn delimited_to_xlsx(input: &[u8], delimiter: char) -> Result<Vec<u8>, String> {
    let text = String::from_utf8_lossy(input);
    let rows = parse_delimited(&text, delimiter)?;
    let mut workbook = Workbook::new();
    let bold = Format::new().set_bold();
    let sheet = workbook.add_worksheet();
    for (row_index, row) in rows.iter().enumerate() {
        let row_number = row_index as u32;
        for (column, value) in row.iter().enumerate() {
            let column_number =
                u16::try_from(column).map_err(|_| "слишком много столбцов для XLSX".to_owned())?;
            if row_index == 0 {
                sheet
                    .write_string_with_format(row_number, column_number, value.as_str(), &bold)
                    .map_err(xlsx_error)?;
            } else if let Some(number) = parse_cell_number(value) {
                sheet
                    .write_number(row_number, column_number, number)
                    .map_err(xlsx_error)?;
            } else if !value.is_empty() {
                sheet
                    .write_string(row_number, column_number, value.as_str())
                    .map_err(xlsx_error)?;
            }
        }
    }
    workbook.save_to_buffer().map_err(xlsx_error)
}

fn xlsx_error(err: rust_xlsxwriter::XlsxError) -> String {
    format!("не удалось записать XLSX: {err}")
}

/// Numbers that are safe to turn into spreadsheet numbers: plain integers
/// without leading zeros and plain decimals. Everything else (phone numbers,
/// codes like `007`, dates with unknown locale) stays text.
fn parse_cell_number(raw: &str) -> Option<f64> {
    if raw.is_empty() || raw.trim() != raw {
        return None;
    }
    let digits = raw.strip_prefix('-').unwrap_or(raw);
    let (integer, fraction) = match digits.split_once('.') {
        Some((integer, fraction)) => (integer, Some(fraction)),
        None => (digits, None),
    };
    if integer.is_empty() || !integer.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if (integer.len() > 1 && integer.starts_with('0')) || integer.len() > 15 {
        return None;
    }
    if let Some(fraction) = fraction
        && (fraction.is_empty()
            || fraction.len() > 15
            || !fraction.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return None;
    }
    let value: f64 = raw.parse().ok()?;
    value.is_finite().then_some(value)
}

/// XLSX / XLSM / XLSB / XLS / ODS → CSV of the first worksheet.
pub(crate) fn spreadsheet_to_csv(input: &[u8]) -> Result<Vec<u8>, String> {
    let mut workbook = open_workbook_auto_from_rs(Cursor::new(input))
        .map_err(|err| format!("не удалось открыть таблицу: {err}"))?;
    let range = match workbook.worksheet_range_at(0) {
        Some(Ok(range)) => range,
        Some(Err(err)) => return Err(format!("не удалось прочитать лист: {err}")),
        None => return Err("в книге нет листов".to_owned()),
    };
    let mut rows: Vec<Vec<String>> = Vec::new();
    for row in range.rows() {
        let mut cells: Vec<String> = row.iter().map(cell_text).collect();
        while cells.last().is_some_and(|cell| cell.is_empty()) {
            cells.pop();
        }
        rows.push(cells);
    }
    while rows.last().is_some_and(|row| row.is_empty()) {
        rows.pop();
    }
    Ok(serialize_delimited(&rows, ',').into_bytes())
}

fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(text) => text.clone(),
        Data::Int(number) => number.to_string(),
        Data::Float(number) => format!("{number}"),
        Data::Bool(flag) => if *flag { "TRUE" } else { "FALSE" }.to_owned(),
        Data::DateTime(datetime) => datetime
            .as_datetime()
            .map(|value| value.to_string())
            .unwrap_or_else(|| format!("{}", datetime.as_f64())),
        Data::DateTimeIso(text) | Data::DurationIso(text) => text.clone(),
        Data::Error(err) => err.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_stay_text_only_when_they_are_not_plain_numbers() {
        assert_eq!(parse_cell_number("42"), Some(42.0));
        assert_eq!(parse_cell_number("-7"), Some(-7.0));
        assert_eq!(parse_cell_number("3.5"), Some(3.5));
        assert_eq!(parse_cell_number("0.25"), Some(0.25));
        assert_eq!(parse_cell_number("0"), Some(0.0));
        assert_eq!(parse_cell_number("007"), None);
        assert_eq!(parse_cell_number("+1"), None);
        assert_eq!(parse_cell_number("1."), None);
        assert_eq!(parse_cell_number(".5"), None);
        assert_eq!(parse_cell_number("1 000"), None);
        assert_eq!(parse_cell_number(" 12"), None);
        assert_eq!(parse_cell_number("12,5"), None);
        assert_eq!(parse_cell_number("2024-01-02"), None);
        assert_eq!(parse_cell_number(""), None);
        assert_eq!(parse_cell_number("1e5"), None);
    }

    #[test]
    fn csv_to_xlsx_round_trips_through_calamine() {
        let csv = b"name,qty,code\napple,3,007\npear,2.5,x1\n";
        let xlsx = delimited_to_xlsx(csv, ',').unwrap();
        assert!(xlsx.starts_with(b"PK"), "xlsx is a zip archive");
        // Read it back with calamine and check types survived.
        let mut workbook = open_workbook_auto_from_rs(Cursor::new(xlsx.as_slice())).unwrap();
        let range = workbook.worksheet_range_at(0).unwrap().unwrap();
        assert_eq!(range.get_value((0, 0)), Some(&Data::String("name".into())));
        assert_eq!(range.get_value((1, 1)), Some(&Data::Float(3.0)));
        assert_eq!(range.get_value((2, 1)), Some(&Data::Float(2.5)));
        assert_eq!(range.get_value((1, 2)), Some(&Data::String("007".into())));

        let back = spreadsheet_to_csv(&xlsx).unwrap();
        assert_eq!(
            String::from_utf8(back).unwrap(),
            "name,qty,code\napple,3,007\npear,2.5,x1\n"
        );
    }

    #[test]
    fn tsv_to_xlsx_keeps_commas_inside_cells() {
        let tsv = b"a\tb\n\"x, y\"\t\"multi\nline\"\n";
        let xlsx = delimited_to_xlsx(tsv, '\t').unwrap();
        let back = String::from_utf8(spreadsheet_to_csv(&xlsx).unwrap()).unwrap();
        assert_eq!(back, "a,b\n\"x, y\",\"multi\nline\"\n");
    }

    #[test]
    fn empty_input_makes_a_single_empty_sheet() {
        let xlsx = delimited_to_xlsx(b"", ',').unwrap();
        let back = spreadsheet_to_csv(&xlsx).unwrap();
        assert_eq!(back, b"");
    }

    #[test]
    fn broken_spreadsheet_input_is_reported() {
        let err = spreadsheet_to_csv(b"not a workbook").unwrap_err();
        assert!(err.contains("таблицу"), "{err}");
    }
}
