//! Built-in file conversion: a format registry, converter edges and a small
//! route planner (in the spirit of Filee's converter graph).
//!
//! Every format lists the extensions it is recognised by; converters are
//! edges `from → to` over in-memory bytes, and a conversion is the shortest
//! chain of at most [`MAX_STEPS`] edges (for example `md → html → txt` or
//! `tsv → csv → json`). Outputs land next to the source under a unique name
//! (`photo (2).jpg`) and the source is never touched.

mod docx;
mod images;
mod pdf;
mod sheets;
mod text;

use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub use docx::docx_html;

/// How many converter edges a route may chain.
const MAX_STEPS: usize = 3;

/// One file format the converter knows about.
#[derive(Debug, Clone, Copy)]
struct Kind {
    /// Identifier and output extension (`jpg`, `png`, `html`, …).
    id: &'static str,
    /// Extensions the format is recognised by (lowercase, without the dot).
    exts: &'static [&'static str],
}

/// Every known format. Also fixes the order target slices are offered in.
const KINDS: &[Kind] = &[
    // Raster images we can read and write.
    Kind {
        id: "png",
        exts: &["png"],
    },
    Kind {
        id: "jpg",
        exts: &["jpg", "jpeg", "jpe", "jfif"],
    },
    Kind {
        id: "webp",
        exts: &["webp"],
    },
    Kind {
        id: "bmp",
        exts: &["bmp"],
    },
    Kind {
        id: "gif",
        exts: &["gif"],
    },
    Kind {
        id: "tiff",
        exts: &["tif", "tiff"],
    },
    Kind {
        id: "ico",
        exts: &["ico"],
    },
    Kind {
        id: "qoi",
        exts: &["qoi"],
    },
    // Raster images we can only read.
    Kind {
        id: "tga",
        exts: &["tga"],
    },
    Kind {
        id: "pnm",
        exts: &["ppm", "pgm", "pbm", "pnm", "pam"],
    },
    // SVG: rendered straight to any raster target.
    Kind {
        id: "svg",
        exts: &["svg", "svgz"],
    },
    // Documents and data.
    Kind {
        id: "pdf",
        exts: &["pdf"],
    },
    Kind {
        id: "md",
        exts: &["md", "markdown"],
    },
    Kind {
        id: "html",
        exts: &["html", "htm"],
    },
    Kind {
        id: "txt",
        exts: &["txt"],
    },
    Kind {
        id: "csv",
        exts: &["csv"],
    },
    Kind {
        id: "tsv",
        exts: &["tsv", "tab"],
    },
    Kind {
        id: "xlsx",
        exts: &["xlsx", "xlsm", "xlsb", "xltx", "xltm"],
    },
    Kind {
        id: "xls",
        exts: &["xls"],
    },
    Kind {
        id: "ods",
        exts: &["ods"],
    },
    Kind {
        id: "json",
        exts: &["json"],
    },
    Kind {
        id: "docx",
        exts: &["docx"],
    },
];

/// Converter edges in priority order.
fn edges() -> &'static [(&'static str, &'static str)] {
    static EDGES: OnceLock<Vec<(&'static str, &'static str)>> = OnceLock::new();
    EDGES.get_or_init(|| {
        let mut list: Vec<(&'static str, &'static str)> = Vec::new();
        // Any readable raster can be written as any encodable raster.
        for from in images::DECODE_RASTER {
            for to in images::ENCODE_RASTER {
                if from != to {
                    list.push((from, to));
                }
            }
        }
        // SVG is rasterised in one step into any encodable raster.
        for to in images::ENCODE_RASTER {
            list.push(("svg", to));
        }
        list.extend([
            ("md", "html"),
            ("html", "txt"),
            ("docx", "html"),
            ("docx", "pdf"),
            ("csv", "tsv"),
            ("tsv", "csv"),
            ("csv", "json"),
            ("json", "csv"),
            ("csv", "xlsx"),
            ("xlsx", "csv"),
            ("xls", "csv"),
            ("ods", "csv"),
        ]);
        list
    })
}

fn kind_of(path: &Path) -> Option<&'static Kind> {
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)?;
    KINDS.iter().find(|kind| kind.exts.contains(&ext.as_str()))
}

/// Shortest chain of converter edges from `from` to `to`, if any (breadth
/// first, at most [`MAX_STEPS`] hops, edge declaration order breaks ties).
fn route(from: &'static str, to: &str) -> Option<Vec<(&'static str, &'static str)>> {
    if from == to {
        return None;
    }
    let mut seen: Vec<&'static str> = vec![from];
    let mut queue: VecDeque<(&'static str, Vec<(&'static str, &'static str)>)> = VecDeque::new();
    queue.push_back((from, Vec::new()));
    while let Some((node, steps)) = queue.pop_front() {
        if steps.len() >= MAX_STEPS {
            continue;
        }
        for edge in edges() {
            if edge.0 != node {
                continue;
            }
            let mut next = steps.clone();
            next.push(*edge);
            if edge.1 == to {
                return Some(next);
            }
            if !seen.contains(&edge.1) {
                seen.push(edge.1);
                queue.push_back((edge.1, next));
            }
        }
    }
    None
}

/// Formats a file of `kind` can be converted to, in display order.
fn targets_of(kind: &'static str) -> Vec<&'static str> {
    KINDS
        .iter()
        .map(|candidate| candidate.id)
        .filter(|id| *id != kind && route(kind, id).is_some())
        .collect()
}

/// Output formats every path in `paths` can be converted to: the intersection
/// of each file's reachable targets. Folders and unknown extensions
/// contribute nothing, so a mixed drag only offers formats that make sense
/// for the whole set.
pub fn convert_targets(paths: &[String]) -> Vec<String> {
    if paths.is_empty() {
        return Vec::new();
    }
    let mut common: Option<Vec<&'static str>> = None;
    for raw in paths {
        let path = Path::new(raw);
        if !path.is_file() {
            return Vec::new();
        }
        let Some(kind) = kind_of(path) else {
            return Vec::new();
        };
        let available = targets_of(kind.id);
        common = Some(match common {
            None => available,
            Some(previous) => previous
                .into_iter()
                .filter(|id| available.contains(id))
                .collect(),
        });
    }
    common
        .unwrap_or_default()
        .into_iter()
        .map(str::to_owned)
        .collect()
}

/// Converts one file next to its source into `target` and returns the new
/// file's path. The output name is unique (`photo (2).jpg`), never
/// overwriting an existing file or the source itself.
pub fn convert_file(src: &Path, target: &str) -> Result<PathBuf, String> {
    let kind = kind_of(src).ok_or_else(|| match src.extension().and_then(|ext| ext.to_str()) {
        Some(ext) => format!("формат .{ext} не поддерживается"),
        None => "у файла нет расширения".to_owned(),
    })?;
    let target_kind = KINDS
        .iter()
        .find(|candidate| candidate.id == target)
        .ok_or_else(|| format!("формат {target} не поддерживается"))?;
    if target_kind.id == kind.id {
        return Err("формат уже совпадает".to_owned());
    }
    let steps = route(kind.id, target_kind.id).ok_or_else(|| {
        format!(
            "конвертация .{} → {target} не поддерживается",
            kind.exts.first().copied().unwrap_or(kind.id)
        )
    })?;
    let mut data = fs::read(src).map_err(|err| format!("не удалось прочитать файл: {err}"))?;
    for (from, to) in steps {
        data = run_step(from, to, &data)?;
    }
    write_unique(src, target_kind.id, &data)
}

/// Runs one converter edge over in-memory bytes.
fn run_step(from: &str, to: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if images::DECODE_RASTER.contains(&from) {
        let img = images::decode_raster(from, data)?;
        return images::encode_raster(img, to);
    }
    match (from, to) {
        ("svg", target) => images::render_svg(data, target),
        ("md", "html") => text::markdown_to_html(data),
        ("html", "txt") => text::html_to_text(data),
        ("docx", "html") => docx::document_html(data).map(String::into_bytes),
        ("docx", "pdf") => pdf::docx_to_pdf(data),
        ("csv", "tsv") => text::convert_delimited(data, ',', '\t'),
        ("tsv", "csv") => text::convert_delimited(data, '\t', ','),
        ("csv", "json") => text::csv_to_json(data, ','),
        ("json", "csv") => text::json_to_csv(data, ','),
        ("csv", "xlsx") => sheets::delimited_to_xlsx(data, ','),
        ("xlsx", "csv") | ("xls", "csv") | ("ods", "csv") => sheets::spreadsheet_to_csv(data),
        (source, target) => Err(format!("нет конвертера {source} → {target}")),
    }
}

/// Writes `bytes` next to `src` as `<stem>.<ext>`, adding ` (2)`, ` (3)`… when
/// that name is taken. `create_new` reserves the name atomically, so two
/// conversions cannot land on the same file.
fn write_unique(src: &Path, ext: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let parent = src
        .parent()
        .ok_or_else(|| "у файла нет родительской папки".to_owned())?;
    let stem = src
        .file_stem()
        .and_then(|stem| stem.to_str())
        .ok_or_else(|| "не удалось разобрать имя файла".to_owned())?;
    for number in 1..=10_000u32 {
        let name = if number == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({number}).{ext}")
        };
        let candidate = parent.join(name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(mut file) => {
                if let Err(err) = file.write_all(bytes) {
                    drop(file);
                    let _ = fs::remove_file(&candidate);
                    return Err(format!("не удалось записать файл: {err}"));
                }
                return Ok(candidate);
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(format!("не удалось создать файл: {err}")),
        }
    }
    Err("слишком много файлов с тем же именем".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
    use std::io::Read;
    use tempfile::tempdir;

    fn path_str(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    fn write_png(dir: &Path, name: &str) -> PathBuf {
        let img = RgbaImage::from_pixel(3, 2, Rgba([240, 30, 30, 255]));
        let path = dir.join(name);
        DynamicImage::ImageRgba8(img)
            .save_with_format(&path, ImageFormat::Png)
            .unwrap();
        path
    }

    fn read_text(path: &Path) -> String {
        let mut text = String::new();
        std::fs::File::open(path)
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        text
    }

    #[test]
    fn targets_of_a_png_exclude_png_and_keep_the_order() {
        let dir = tempdir().unwrap();
        let png = write_png(dir.path(), "a.png");
        let targets = convert_targets(&[path_str(&png)]);
        assert_eq!(
            targets,
            vec!["jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi"]
        );
    }

    #[test]
    fn targets_of_a_mixed_selection_are_the_intersection() {
        let dir = tempdir().unwrap();
        let png = write_png(dir.path(), "a.png");
        let jpg = dir.path().join("b.jpg");
        fs::write(&jpg, b"not decoded here").unwrap();
        let targets = convert_targets(&[path_str(&png), path_str(&jpg)]);
        assert_eq!(targets, vec!["webp", "bmp", "gif", "tiff", "ico", "qoi"]);
    }

    #[test]
    fn targets_are_empty_for_folders_unknown_files_and_txt() {
        let dir = tempdir().unwrap();
        let folder = dir.path().join("fake.png");
        fs::create_dir(&folder).unwrap();
        let txt = dir.path().join("notes.txt");
        fs::write(&txt, b"hi").unwrap();
        let png = write_png(dir.path(), "a.png");

        assert!(convert_targets(&[path_str(&folder)]).is_empty());
        assert!(convert_targets(&[path_str(&txt)]).is_empty());
        assert!(convert_targets(&[path_str(&png), path_str(&folder)]).is_empty());
        assert!(convert_targets(&[]).is_empty());
    }

    #[test]
    fn decode_only_formats_are_sources_but_never_targets() {
        let dir = tempdir().unwrap();
        let tga = dir.path().join("shot.tga");
        fs::write(&tga, b"placeholder").unwrap();
        let targets = convert_targets(&[path_str(&tga)]);
        assert!(targets.contains(&"png".to_owned()));
        assert!(!targets.contains(&"tga".to_owned()));
        assert!(!targets.contains(&"pnm".to_owned()));
    }

    #[test]
    fn png_to_jpg_writes_a_unique_file_next_to_the_source() {
        let dir = tempdir().unwrap();
        let png = write_png(dir.path(), "photo.png");

        let out = convert_file(&png, "jpg").unwrap();
        assert_eq!(out, dir.path().join("photo.jpg"));
        assert!(out.exists());
        let decoded = image::open(&out).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (3, 2));

        let again = convert_file(&png, "jpg").unwrap();
        assert_eq!(again, dir.path().join("photo (2).jpg"));
        assert!(again.exists());
    }

    #[test]
    fn transparent_pixels_become_white_in_jpg() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("clear.png");
        let img = RgbaImage::from_pixel(4, 4, Rgba([255, 0, 0, 0]));
        DynamicImage::ImageRgba8(img)
            .save_with_format(&src, ImageFormat::Png)
            .unwrap();

        let out = convert_file(&src, "jpg").unwrap();
        let pixel = image::open(&out).unwrap().to_rgb8().get_pixel(0, 0).0;
        assert!(
            pixel.iter().all(|&c| c > 235),
            "transparent red should flatten onto white, got {pixel:?}"
        );
    }

    #[test]
    fn every_encoder_target_decodes_back() {
        let dir = tempdir().unwrap();
        let png = write_png(dir.path(), "icon.png");
        for target in ["jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi"] {
            let out = convert_file(&png, target).unwrap();
            assert!(out.exists(), "{target} output missing");
            let decoded = image::open(&out).unwrap();
            assert!(decoded.width() >= 1 && decoded.height() >= 1, "{target}");
        }
        // png from a different source format
        let webp = convert_file(&png, "webp").unwrap();
        let back = convert_file(&webp, "png").unwrap();
        assert!(back.exists());
        assert_eq!(back.extension().unwrap(), "png");
    }

    #[test]
    fn ico_is_capped_to_256_pixels() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("big.png");
        let img = RgbaImage::from_pixel(600, 300, Rgba([10, 200, 30, 255]));
        DynamicImage::ImageRgba8(img)
            .save_with_format(&src, ImageFormat::Png)
            .unwrap();

        let out = convert_file(&src, "ico").unwrap();
        let decoded = image::open(&out).unwrap();
        assert!(decoded.width() <= 256 && decoded.height() <= 256);
        assert_eq!((decoded.width(), decoded.height()), (256, 128));
    }

    #[test]
    fn rejects_same_format_unknown_targets_and_broken_images() {
        let dir = tempdir().unwrap();
        let png = write_png(dir.path(), "a.png");
        assert!(convert_file(&png, "png").unwrap_err().contains("совпадает"));
        assert!(
            convert_file(&png, "xyz")
                .unwrap_err()
                .contains("не поддерживается")
        );

        let broken = dir.path().join("broken.jpg");
        fs::write(&broken, b"definitely not an image").unwrap();
        let err = convert_file(&broken, "png").unwrap_err();
        assert!(err.contains("прочитать"), "{err}");
    }

    #[test]
    fn svg_converts_to_raster_formats() {
        let dir = tempdir().unwrap();
        let svg = dir.path().join("logo.svg");
        fs::write(
            &svg,
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="6"><rect width="8" height="6" fill="#3366cc"/></svg>"##,
        )
        .unwrap();
        assert_eq!(
            convert_targets(&[path_str(&svg)]),
            vec!["png", "jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi"]
        );

        let png = convert_file(&svg, "png").unwrap();
        assert_eq!(png, dir.path().join("logo.png"));
        let decoded = image::open(&png).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (8, 6));

        let jpg = convert_file(&svg, "jpg").unwrap();
        assert!(jpg.exists());
        assert_eq!(image::open(&jpg).unwrap().width(), 8);
    }

    #[test]
    fn markdown_converts_to_html_and_txt_through_two_steps() {
        let dir = tempdir().unwrap();
        let md = dir.path().join("readme.md");
        fs::write(&md, "# Title\n\nSome **bold** text\n").unwrap();
        assert_eq!(convert_targets(&[path_str(&md)]), vec!["html", "txt"]);

        let html = convert_file(&md, "html").unwrap();
        assert_eq!(html, dir.path().join("readme.html"));
        let body = read_text(&html);
        assert!(body.contains("<h1>Title</h1>"), "{body}");
        assert!(body.contains("<strong>bold</strong>"), "{body}");

        let txt = convert_file(&md, "txt").unwrap();
        assert_eq!(txt, dir.path().join("readme.txt"));
        assert_eq!(read_text(&txt), "Title\n\nSome bold text\n");

        // A second conversion gets the next free name.
        let again = convert_file(&md, "html").unwrap();
        assert_eq!(again, dir.path().join("readme (2).html"));
    }

    #[test]
    fn html_converts_to_txt() {
        let dir = tempdir().unwrap();
        let html = dir.path().join("page.html");
        fs::write(&html, "<h1>Hi</h1><p>a &amp; b</p>").unwrap();
        assert_eq!(convert_targets(&[path_str(&html)]), vec!["txt"]);
        let txt = convert_file(&html, "txt").unwrap();
        assert_eq!(read_text(&txt), "Hi\n\na & b\n");
    }

    #[test]
    fn docx_converts_to_html_and_txt() {
        let dir = tempdir().unwrap();
        let xml = r#"<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:t xml:space="preserve"> world</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p></w:body></w:document>"#;
        let zip = docx::build_zip(&[("word/document.xml", 0, xml.as_bytes().to_vec())]);
        let docx = dir.path().join("report.docx");
        fs::write(&docx, zip).unwrap();
        assert_eq!(
            convert_targets(&[path_str(&docx)]),
            vec!["pdf", "html", "txt"]
        );

        let html = convert_file(&docx, "html").unwrap();
        let page = read_text(&html);
        assert!(page.starts_with("<!doctype html>"), "{page}");
        assert!(page.contains("<p>Hello world</p>"), "{page}");
        assert!(page.contains("<h1>Title</h1>"), "{page}");

        let txt = convert_file(&docx, "txt").unwrap();
        assert_eq!(read_text(&txt), "Hello world\n\nTitle\n");
    }

    #[test]
    fn data_tables_convert_between_csv_tsv_and_json() {
        let dir = tempdir().unwrap();
        let csv = dir.path().join("table.csv");
        fs::write(&csv, "name,note\nA,\"x, y\"\nB,z\n").unwrap();
        assert_eq!(
            convert_targets(&[path_str(&csv)]),
            vec!["tsv", "xlsx", "json"]
        );

        let json = convert_file(&csv, "json").unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&read_text(&json)).unwrap();
        assert_eq!(parsed[0]["note"], "x, y");
        assert_eq!(parsed[1]["name"], "B");

        let tsv = convert_file(&csv, "tsv").unwrap();
        assert_eq!(read_text(&tsv), "name\tnote\nA\tx, y\nB\tz\n");

        // tsv → json goes through csv (two steps).
        let from_tsv = convert_file(&tsv, "json").unwrap();
        assert_eq!(from_tsv, dir.path().join("table (2).json"));
        let parsed_again: serde_json::Value = serde_json::from_str(&read_text(&from_tsv)).unwrap();
        assert_eq!(parsed_again[0]["name"], "A");

        // json → tsv goes through csv too.
        let back = dir.path().join("back.json");
        fs::write(&back, r#"[{"a":"1","b":"2"},{"a":"3","b":"4"}]"#).unwrap();
        let back_csv = convert_file(&back, "tsv").unwrap();
        assert_eq!(read_text(&back_csv), "a\tb\n1\t2\n3\t4\n");
    }

    #[test]
    fn csv_converts_to_xlsx_and_back_through_calamine() {
        let dir = tempdir().unwrap();
        let csv = dir.path().join("sales.csv");
        fs::write(&csv, "item,qty,code\napple,3,007\npear,2.5,x1\n").unwrap();
        let xlsx = convert_file(&csv, "xlsx").unwrap();
        assert_eq!(xlsx, dir.path().join("sales.xlsx"));
        let bytes = fs::read(&xlsx).unwrap();
        assert!(bytes.starts_with(b"PK"));
        assert_eq!(
            convert_targets(&[path_str(&xlsx)]),
            vec!["csv", "tsv", "json"]
        );
        // The source csv already holds that name, so the round trip gets (2).
        let back = convert_file(&xlsx, "csv").unwrap();
        assert_eq!(back, dir.path().join("sales (2).csv"));
        assert_eq!(
            read_text(&back),
            "item,qty,code\napple,3,007\npear,2.5,x1\n"
        );
        // xlsx → json goes through csv.
        let json = convert_file(&xlsx, "json").unwrap();
        assert_eq!(json, dir.path().join("sales.json"));
        let parsed: serde_json::Value = serde_json::from_str(&read_text(&json)).unwrap();
        assert_eq!(parsed[1]["qty"], "2.5");

        // json → xlsx chains through csv as well.
        let rows = dir.path().join("rows.json");
        fs::write(&rows, r#"[{"a":"1","b":"x"},{"a":"2","b":"y"}]"#).unwrap();
        let rows_xlsx = convert_file(&rows, "xlsx").unwrap();
        assert!(std::fs::read(&rows_xlsx).unwrap().starts_with(b"PK"));
    }

    #[test]
    fn docx_converts_to_pdf_file() {
        if !pdf::fonts_available() {
            return;
        }
        let dir = tempdir().unwrap();
        let xml = r#"<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Заголовок</w:t></w:r></w:p><w:p><w:r><w:t>Текст отчёта</w:t></w:r></w:p></w:body></w:document>"#;
        let zip = docx::build_zip(&[("word/document.xml", 0, xml.as_bytes().to_vec())]);
        let docx = dir.path().join("report.docx");
        fs::write(&docx, zip).unwrap();
        let pdf = convert_file(&docx, "pdf").unwrap();
        assert_eq!(pdf, dir.path().join("report.pdf"));
        let bytes = fs::read(&pdf).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(bytes.len() > 4096);
        let again = convert_file(&docx, "pdf").unwrap();
        assert_eq!(again, dir.path().join("report (2).pdf"));
    }

    #[test]
    fn multi_selection_of_mixed_documents_intersects_targets() {
        let dir = tempdir().unwrap();
        let md = dir.path().join("a.md");
        fs::write(&md, "# x").unwrap();
        let docx = dir.path().join("b.docx");
        let zip = docx::build_zip(&[(
            "word/document.xml",
            0,
            b"<w:document><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>"
                .to_vec(),
        )]);
        fs::write(&docx, zip).unwrap();
        assert_eq!(
            convert_targets(&[path_str(&md), path_str(&docx)]),
            vec!["html", "txt"]
        );
    }
}
