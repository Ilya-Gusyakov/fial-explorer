//! `.docx` → PDF: a small layout engine over printpdf.
//!
//! Headings, paragraphs with bold/italic runs, list bullets, simple tables
//! (cells joined with ` | `) and explicit page breaks are laid out on A4
//! pages. Text uses system fonts (Segoe UI / Arial / Tahoma / …, DejaVu as a
//! fallback) embedded as TrueType so Cyrillic and other Unicode text renders
//! in every viewer; word wrapping measures the font's own advance widths.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use printpdf::{
    Color, FontId, Mm, Op, ParsedFont, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions, Point,
    Pt, Rgb, TextItem,
};

use super::docx::{DocBlock, DocRun, docx_blocks};

const PAGE_W: f32 = 210.0;
const PAGE_H: f32 = 297.0;
const MARGIN_X: f32 = 20.0;
const MARGIN_TOP: f32 = 20.0;
const MARGIN_BOTTOM: f32 = 20.0;
const CONTENT_W: f32 = PAGE_W - MARGIN_X * 2.0;
const PT_TO_MM: f32 = 25.4 / 72.0;
const LINE_FACTOR: f32 = 1.42;
const BODY_PT: f32 = 11.0;
const TEXT_RGB: (f32, f32, f32) = (0.12, 0.12, 0.14);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Face {
    Regular,
    Bold,
    Italic,
    BoldItalic,
}

impl Face {
    fn index(self) -> usize {
        match self {
            Face::Regular => 0,
            Face::Bold => 1,
            Face::Italic => 2,
            Face::BoldItalic => 3,
        }
    }
}

/// Candidate font files per face, best first. All of them cover Cyrillic.
const FONT_FILES: [&[&str]; 4] = [
    &[
        "segoeui.ttf",
        "arial.ttf",
        "tahoma.ttf",
        "verdana.ttf",
        "calibri.ttf",
        "DejaVuSans.ttf",
        "LiberationSans-Regular.ttf",
    ],
    &[
        "segoeuib.ttf",
        "arialbd.ttf",
        "tahomabd.ttf",
        "verdanab.ttf",
        "calibrib.ttf",
        "DejaVuSans-Bold.ttf",
        "LiberationSans-Bold.ttf",
    ],
    &[
        "segoeuii.ttf",
        "ariali.ttf",
        "tahomai.ttf",
        "verdanai.ttf",
        "calibrii.ttf",
        "DejaVuSans-Oblique.ttf",
        "LiberationSans-Italic.ttf",
    ],
    &[
        "segoeuiz.ttf",
        "arialbi.ttf",
        "tahomaz.ttf",
        "verdanaz.ttf",
        "calibriz.ttf",
        "DejaVuSans-BoldOblique.ttf",
        "LiberationSans-BoldItalic.ttf",
    ],
];

struct FontSet {
    faces: [ParsedFont; 4],
}

fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(windir) = std::env::var_os("WINDIR") {
        dirs.push(Path::new(&windir).join("Fonts"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(
            Path::new(&local)
                .join("Microsoft")
                .join("Windows")
                .join("Fonts"),
        );
    }
    dirs.push(PathBuf::from("/usr/share/fonts/truetype/dejavu"));
    dirs.push(PathBuf::from("/usr/share/fonts/truetype/liberation"));
    dirs.push(PathBuf::from("/Library/Fonts"));
    dirs
}

/// Loads the system fonts once per process; missing bold/italic faces fall
/// back to the regular face instead of failing.
fn load_fonts() -> Result<&'static FontSet, String> {
    static CACHE: OnceLock<Result<FontSet, String>> = OnceLock::new();
    CACHE
        .get_or_init(|| {
            let dirs = font_dirs();
            let mut loaded: Vec<Option<ParsedFont>> = Vec::new();
            for candidates in FONT_FILES {
                let mut found = None;
                'search: for dir in &dirs {
                    for name in candidates {
                        let Ok(bytes) = std::fs::read(dir.join(name)) else {
                            continue;
                        };
                        let mut warnings = Vec::new();
                        if let Some(font) = ParsedFont::from_bytes(&bytes, 0, &mut warnings) {
                            found = Some(font);
                            break 'search;
                        }
                    }
                }
                loaded.push(found);
            }
            let mut slots = loaded.into_iter();
            let regular = slots.next().flatten().ok_or_else(|| {
                "не найден системный шрифт для PDF (Segoe UI / Arial / DejaVu Sans)".to_owned()
            })?;
            let bold = slots.next().flatten().unwrap_or_else(|| regular.clone());
            let italic = slots.next().flatten().unwrap_or_else(|| regular.clone());
            let bold_italic = slots.next().flatten().unwrap_or_else(|| bold.clone());
            Ok(FontSet {
                faces: [regular, bold, italic, bold_italic],
            })
        })
        .as_ref()
        .map_err(|err| err.clone())
}

/// Whether the system has a usable font for the PDF layout engine.
#[cfg(test)]
pub(crate) fn fonts_available() -> bool {
    load_fonts().is_ok()
}

fn font_of(fonts: &FontSet, face: Face) -> &ParsedFont {
    &fonts.faces[face.index()]
}

/// Normalises text for both measuring and drawing: tabs become spaces,
/// non-breaking spaces become regular ones and control characters vanish.
fn sanitize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '\t' => out.push_str("    "),
            '\u{00a0}' | '\u{2007}' | '\u{202f}' => out.push(' '),
            '\n' => out.push('\n'),
            ch if ch.is_control() => {}
            ch => out.push(ch),
        }
    }
    out
}

/// Width of `text` in millimetres at `size_pt`, from the font's own advance
/// table (`hmtx` pulled by printpdf when the font was parsed).
fn measure_mm(font: &ParsedFont, text: &str, size_pt: f32) -> f32 {
    if text.is_empty() {
        return 0.0;
    }
    let units_per_em = f32::from(font.units_per_em.max(1));
    let mut units = 0.0f32;
    for ch in text.chars() {
        match font.codepoint_to_glyph.get(&(ch as u32)) {
            Some(glyph) => {
                units += f32::from(font.glyph_widths.get(glyph).copied().unwrap_or(0));
            }
            // A missing glyph draws as .notdef; reserve an average advance.
            None => units += units_per_em * 0.5,
        }
    }
    units / units_per_em * size_pt * PT_TO_MM
}

#[derive(Debug, Clone)]
struct Piece {
    text: String,
    face: Face,
}

enum Token {
    Word(Vec<Piece>),
    Space,
    Newline,
}

fn push_piece(pieces: &mut Vec<Piece>, text: &str, face: Face) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = pieces.last_mut()
        && last.face == face
    {
        last.text.push_str(text);
    } else {
        pieces.push(Piece {
            text: text.to_owned(),
            face,
        });
    }
}

fn face_for(run: &DocRun, force_bold: bool) -> Face {
    match (run.bold || force_bold, run.italic) {
        (false, false) => Face::Regular,
        (true, false) => Face::Bold,
        (false, true) => Face::Italic,
        (true, true) => Face::BoldItalic,
    }
}

/// Splits styled runs into words, explicit spaces and hard line breaks. Runs
/// that meet inside one word stay in the same word as separate pieces.
fn tokenize_runs(runs: &[DocRun], force_bold: bool) -> Vec<Token> {
    let mut tokens: Vec<Token> = Vec::new();
    let mut word: Vec<Piece> = Vec::new();
    for run in runs {
        let face = face_for(run, force_bold);
        let mut run_buf = String::new();
        for ch in sanitize(&run.text).chars() {
            match ch {
                ' ' | '\n' => {
                    push_piece(&mut word, &run_buf, face);
                    run_buf.clear();
                    if !word.is_empty() {
                        tokens.push(Token::Word(std::mem::take(&mut word)));
                    }
                    tokens.push(if ch == ' ' {
                        Token::Space
                    } else {
                        Token::Newline
                    });
                }
                ch => run_buf.push(ch),
            }
        }
        push_piece(&mut word, &run_buf, face);
    }
    if !word.is_empty() {
        tokens.push(Token::Word(word));
    }
    tokens
}

struct Line {
    pieces: Vec<Piece>,
    width_mm: f32,
}

fn append_piece(line: &mut Line, text: &str, face: Face) {
    push_piece(&mut line.pieces, text, face);
}

/// Greedy word wrap at `max_w` millimetres; words longer than a line are
/// broken between characters.
fn wrap(tokens: &[Token], fonts: &FontSet, size_pt: f32, max_w: f32) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    let mut current = Line {
        pieces: Vec::new(),
        width_mm: 0.0,
    };
    let mut pending_space = false;
    let space_w = measure_mm(&fonts.faces[0], " ", size_pt);
    let flush = |line: &mut Line, lines: &mut Vec<Line>| {
        lines.push(std::mem::replace(
            line,
            Line {
                pieces: Vec::new(),
                width_mm: 0.0,
            },
        ));
    };

    for token in tokens {
        match token {
            Token::Space => {
                pending_space = !current.pieces.is_empty();
            }
            Token::Newline => {
                flush(&mut current, &mut lines);
                pending_space = false;
            }
            Token::Word(pieces) => {
                let word_w: f32 = pieces
                    .iter()
                    .map(|piece| measure_mm(font_of(fonts, piece.face), &piece.text, size_pt))
                    .sum();
                let gap = if pending_space && !current.pieces.is_empty() {
                    space_w
                } else {
                    0.0
                };
                if !current.pieces.is_empty() && current.width_mm + gap + word_w > max_w {
                    flush(&mut current, &mut lines);
                    pending_space = false;
                }
                let gap = if pending_space && !current.pieces.is_empty() {
                    space_w
                } else {
                    0.0
                };
                if current.pieces.is_empty() && word_w > max_w {
                    // Break a word that is wider than the whole line.
                    for piece in pieces {
                        let font = font_of(fonts, piece.face);
                        let mut chunk = String::new();
                        let mut chunk_w = 0.0f32;
                        for ch in piece.text.chars() {
                            let mut buffer = [0u8; 4];
                            let ch_w = measure_mm(font, ch.encode_utf8(&mut buffer), size_pt);
                            if current.width_mm + chunk_w + ch_w > max_w
                                && current.width_mm + chunk_w > 0.0
                            {
                                if !chunk.is_empty() {
                                    append_piece(&mut current, &chunk, piece.face);
                                    chunk.clear();
                                    current.width_mm += chunk_w;
                                    chunk_w = 0.0;
                                }
                                flush(&mut current, &mut lines);
                            }
                            chunk.push(ch);
                            chunk_w += ch_w;
                        }
                        if !chunk.is_empty() {
                            append_piece(&mut current, &chunk, piece.face);
                            current.width_mm += chunk_w;
                        }
                    }
                } else {
                    if gap > 0.0 {
                        append_piece(&mut current, " ", Face::Regular);
                        current.width_mm += gap;
                    }
                    for piece in pieces {
                        append_piece(&mut current, &piece.text, piece.face);
                        current.width_mm +=
                            measure_mm(font_of(fonts, piece.face), &piece.text, size_pt);
                    }
                }
                pending_space = false;
            }
        }
    }
    if !current.pieces.is_empty() || lines.is_empty() {
        lines.push(current);
    }
    lines
}

struct Renderer<'a> {
    fonts: &'a FontSet,
    font_ids: [FontId; 4],
    pages: Vec<Vec<Op>>,
    ops: Vec<Op>,
    /// Top of the next line, millimetres from the top of the current page.
    y: f32,
}

impl<'a> Renderer<'a> {
    fn new_page(&mut self) {
        self.pages.push(std::mem::take(&mut self.ops));
        self.y = MARGIN_TOP;
    }

    fn line_height(size_pt: f32) -> f32 {
        size_pt * PT_TO_MM * LINE_FACTOR
    }

    fn ensure_space(&mut self, needed_mm: f32) {
        if self.y > MARGIN_TOP && self.y + needed_mm > PAGE_H - MARGIN_BOTTOM {
            self.new_page();
        }
    }

    fn draw_line(&mut self, line: &Line, size_pt: f32, x_start: f32) {
        let line_h = Self::line_height(size_pt);
        self.ensure_space(line_h);
        let baseline = PAGE_H - (self.y + size_pt * PT_TO_MM * 0.80);
        if !line.pieces.is_empty() {
            self.ops.push(Op::StartTextSection);
            self.ops.push(Op::SetFillColor {
                col: Color::Rgb(Rgb::new(TEXT_RGB.0, TEXT_RGB.1, TEXT_RGB.2, None)),
            });
            // `SetTextCursor` writes a relative `Td`, and the text pen already
            // advances by each shown glyph's advance width, so the cursor is
            // placed once at the line start and every piece (even with a
            // different face) continues from where the previous one ended.
            let mut last_face: Option<Face> = None;
            for (index, piece) in line.pieces.iter().enumerate() {
                if index == 0 || last_face != Some(piece.face) {
                    self.ops.push(Op::SetFont {
                        font: PdfFontHandle::External(self.font_ids[piece.face.index()].clone()),
                        size: Pt(size_pt),
                    });
                    last_face = Some(piece.face);
                }
                if index == 0 {
                    self.ops.push(Op::SetTextCursor {
                        pos: Point::new(Mm(x_start), Mm(baseline)),
                    });
                }
                self.ops.push(Op::ShowText {
                    items: vec![TextItem::Text(piece.text.clone())],
                });
            }
            self.ops.push(Op::EndTextSection);
        }
        self.y += line_h;
    }
}

fn bullet_prefix(fonts: &FontSet) -> &'static str {
    if fonts.faces[0].codepoint_to_glyph.contains_key(&0x2022) {
        "• "
    } else {
        "- "
    }
}

fn render_paragraph(renderer: &mut Renderer, heading: u8, list: bool, runs: &[DocRun]) {
    let (size_pt, force_bold, indent, space_before_pt, space_after_pt, bullet) = match heading {
        1 => (20.0, true, 0.0, 14.0, 6.0, false),
        2 => (16.0, true, 0.0, 12.0, 5.0, false),
        3 => (13.5, true, 0.0, 10.0, 4.0, false),
        4 => (12.0, true, 0.0, 8.0, 4.0, false),
        _ if list => (BODY_PT, false, 4.0, 0.0, 2.0, true),
        _ => (BODY_PT, false, 0.0, 0.0, 6.0, false),
    };
    let tokens = tokenize_runs(runs, force_bold);
    let has_words = tokens.iter().any(|token| matches!(token, Token::Word(_)));
    if !has_words {
        // Empty paragraph: keep a blank body line (skip leading blanks).
        if renderer.y > MARGIN_TOP {
            let line_h = Renderer::line_height(BODY_PT);
            renderer.ensure_space(line_h);
            renderer.y += line_h;
        }
        return;
    }
    if renderer.y > MARGIN_TOP && space_before_pt > 0.0 {
        renderer.y += space_before_pt * PT_TO_MM;
    }
    let bullet_text = if bullet {
        bullet_prefix(renderer.fonts)
    } else {
        ""
    };
    let hanging = if bullet {
        measure_mm(&renderer.fonts.faces[0], bullet_text, size_pt)
    } else {
        0.0
    };
    let max_w = CONTENT_W - indent - hanging;
    let lines = wrap(&tokens, renderer.fonts, size_pt, max_w);
    for (index, line) in lines.iter().enumerate() {
        if index == 0 && bullet && !bullet_text.is_empty() {
            let mut pieces = Vec::with_capacity(line.pieces.len() + 1);
            pieces.push(Piece {
                text: bullet_text.to_owned(),
                face: Face::Regular,
            });
            pieces.extend(line.pieces.iter().cloned());
            let with_bullet = Line {
                pieces,
                width_mm: line.width_mm + hanging,
            };
            renderer.draw_line(&with_bullet, size_pt, MARGIN_X + indent);
        } else {
            renderer.draw_line(line, size_pt, MARGIN_X + indent + hanging);
        }
    }
    renderer.y += space_after_pt * PT_TO_MM;
}

/// Renders the `.docx` document model into PDF bytes (A4).
pub(crate) fn docx_to_pdf(data: &[u8]) -> Result<Vec<u8>, String> {
    let blocks = docx_blocks(data)?;
    render_blocks(&blocks)
}

fn render_blocks(blocks: &[DocBlock]) -> Result<Vec<u8>, String> {
    let fonts = load_fonts()?;
    let mut doc = PdfDocument::new("Документ");
    let font_ids = [
        doc.add_font(&fonts.faces[0]),
        doc.add_font(&fonts.faces[1]),
        doc.add_font(&fonts.faces[2]),
        doc.add_font(&fonts.faces[3]),
    ];
    let mut renderer = Renderer {
        fonts,
        font_ids,
        pages: Vec::new(),
        ops: Vec::new(),
        y: MARGIN_TOP,
    };
    for block in blocks {
        match block {
            DocBlock::PageBreak => {
                if renderer.y > MARGIN_TOP || !renderer.ops.is_empty() {
                    renderer.new_page();
                }
            }
            DocBlock::Paragraph {
                heading,
                list,
                runs,
            } => render_paragraph(&mut renderer, *heading, *list, runs),
        }
    }
    renderer.pages.push(std::mem::take(&mut renderer.ops));

    let pages: Vec<PdfPage> = renderer
        .pages
        .into_iter()
        .map(|ops| PdfPage::new(Mm(PAGE_W), Mm(PAGE_H), ops))
        .collect();
    doc.with_pages(pages);
    let mut warnings = Vec::new();
    let bytes = doc.save(&PdfSaveOptions::default(), &mut warnings);
    if !bytes.starts_with(b"%PDF") {
        return Err("не удалось собрать PDF".to_owned());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::convert::docx::build_zip;

    fn docx(xml: &str) -> Vec<u8> {
        build_zip(&[("word/document.xml", 0, xml.as_bytes().to_vec())])
    }

    /// Counts page objects in the saved PDF (lopdf writes `/Type/Page`
    /// without a separating space; `/Type/Pages` is the page tree node).
    fn page_count(pdf: &[u8]) -> usize {
        let text = String::from_utf8_lossy(pdf).replace(' ', "");
        text.matches("/Type/Page").count() - text.matches("/Type/Pages").count()
    }

    fn skip_without_fonts() -> bool {
        load_fonts().is_err()
    }

    #[test]
    fn renders_a_minimal_document_with_cyrillic() {
        if skip_without_fonts() {
            return;
        }
        let xml = r#"<w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Отчёт</w:t></w:r></w:p>
            <w:p><w:r><w:t>Первый </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>жирный</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t> курсив</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>пункт списка</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>"#;
        let pdf = docx_to_pdf(&docx(xml)).unwrap();
        assert!(pdf.starts_with(b"%PDF-"), "starts with header");
        assert!(page_count(&pdf) >= 1, "at least one page");
        assert!(pdf.len() > 4096, "fonts are embedded, pdf is not a stub");
        let text = String::from_utf8_lossy(&pdf);
        assert!(
            text.contains("/ToUnicode"),
            "text stays searchable/copyable"
        );
    }

    #[test]
    fn long_documents_paginate_and_breaks_start_new_pages() {
        if skip_without_fonts() {
            return;
        }
        let mut xml = String::from("<w:body>");
        for index in 0..120 {
            xml.push_str(&format!(
                "<w:p><w:r><w:t>Строка номер {index} — довольно длинный абзац, который должен переноситься по словам на следующую строку, чтобы проверить и разбиение на страницы.</w:t></w:r></w:p>"
            ));
        }
        xml.push_str("<w:p><w:r><w:t>до разрыва</w:t><w:br w:type=\"page\"/><w:t>после разрыва</w:t></w:r></w:p>");
        xml.push_str("</w:body>");
        let pdf = docx_to_pdf(&docx(&xml)).unwrap();
        assert!(page_count(&pdf) >= 3, "pages: {}", page_count(&pdf));
    }

    #[test]
    fn empty_document_and_broken_docx_behave() {
        if skip_without_fonts() {
            return;
        }
        let pdf = docx_to_pdf(&docx("<w:body></w:body>")).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        assert_eq!(page_count(&pdf), 1);
        assert!(docx_to_pdf(b"not a zip").is_err());
    }

    #[test]
    fn tokenizer_and_wrap_keep_words_styles_and_line_width() {
        if skip_without_fonts() {
            return;
        }
        let fonts = load_fonts().unwrap();
        let runs = vec![
            DocRun {
                text: "Привет ".into(),
                bold: false,
                italic: false,
            },
            DocRun {
                text: "жирный".into(),
                bold: true,
                italic: false,
            },
            DocRun {
                text: " мир".into(),
                bold: false,
                italic: false,
            },
        ];
        let tokens = tokenize_runs(&runs, false);
        let joined: String = tokens
            .iter()
            .map(|token| match token {
                Token::Word(pieces) => pieces
                    .iter()
                    .map(|piece| piece.text.clone())
                    .collect::<String>(),
                Token::Space => " ".to_owned(),
                Token::Newline => "\n".to_owned(),
            })
            .collect();
        assert_eq!(joined, "Привет жирный мир");

        let lines = wrap(&tokens, fonts, 11.0, 200.0);
        assert_eq!(lines.len(), 1);
        let text: String = lines[0]
            .pieces
            .iter()
            .map(|piece| piece.text.as_str())
            .collect();
        assert_eq!(text, "Привет жирный мир");
        assert!(
            lines[0]
                .pieces
                .iter()
                .any(|piece| piece.face == Face::Bold && piece.text == "жирный")
        );

        let narrow = wrap(&tokens, fonts, 11.0, 22.0);
        assert!(narrow.len() >= 2, "narrow column should wrap");
        for line in &narrow {
            assert!(line.width_mm <= 22.01, "line too wide: {}", line.width_mm);
            assert!(!line.pieces.is_empty());
        }
    }

    #[test]
    fn very_long_words_are_broken_between_characters() {
        if skip_without_fonts() {
            return;
        }
        let long = "x".repeat(400);
        let xml = format!("<w:body><w:p><w:r><w:t>{long}</w:t></w:r></w:p></w:body>");
        let pdf = docx_to_pdf(&docx(&xml)).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
    }
}
