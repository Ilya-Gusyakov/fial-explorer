//! Built-in file conversion: an image format registry and converters.
//!
//! Modelled after Filee's converter graph in miniature: every format declares
//! which extensions it reads and whether it can be written; converting from one
//! image format to another is a single edge. Output files land next to the
//! source under a unique name (`photo (2).jpg`) and the source is never touched.

use std::fs::{self, OpenOptions};
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};

use image::codecs::gif::GifEncoder;
use image::codecs::ico::IcoEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::webp::WebPEncoder;
use image::{DynamicImage, ExtendedColorType, ImageEncoder};

/// One image format the converter knows about.
#[derive(Debug, Clone, Copy)]
struct ImageKind {
    /// Identifier and output extension (`jpg`, `png`, …).
    id: &'static str,
    /// Extensions the format is recognised by (lowercase, without the dot).
    exts: &'static [&'static str],
    /// Whether the format can be an output; decode-only ones are sources only.
    can_encode: bool,
}

/// Formats in the order target slices are offered.
const IMAGE_KINDS: &[ImageKind] = &[
    ImageKind {
        id: "png",
        exts: &["png"],
        can_encode: true,
    },
    ImageKind {
        id: "jpg",
        exts: &["jpg", "jpeg", "jpe", "jfif"],
        can_encode: true,
    },
    ImageKind {
        id: "webp",
        exts: &["webp"],
        can_encode: true,
    },
    ImageKind {
        id: "bmp",
        exts: &["bmp"],
        can_encode: true,
    },
    ImageKind {
        id: "gif",
        exts: &["gif"],
        can_encode: true,
    },
    ImageKind {
        id: "tiff",
        exts: &["tif", "tiff"],
        can_encode: true,
    },
    ImageKind {
        id: "ico",
        exts: &["ico"],
        can_encode: true,
    },
    ImageKind {
        id: "qoi",
        exts: &["qoi"],
        can_encode: true,
    },
    ImageKind {
        id: "tga",
        exts: &["tga"],
        can_encode: false,
    },
    ImageKind {
        id: "ppm",
        exts: &["ppm", "pgm", "pbm", "pnm", "pam"],
        can_encode: false,
    },
];

/// Output formats every path in `paths` can be converted to: the intersection
/// of each file's targets. Folders and unknown extensions contribute nothing,
/// so a mixed drag only offers formats that make sense for the whole set.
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
        let available: Vec<&'static str> = IMAGE_KINDS
            .iter()
            .filter(|candidate| candidate.can_encode && candidate.id != kind.id)
            .map(|candidate| candidate.id)
            .collect();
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

/// Converts one image file next to its source into `target` and returns the
/// new file's path. The output name is unique (`photo (2).jpg`), never
/// overwriting an existing file or the source itself.
pub fn convert_file(src: &Path, target: &str) -> Result<PathBuf, String> {
    let kind = kind_of(src).ok_or_else(|| match extension_of(src) {
        Some(ext) => format!("формат .{ext} не поддерживается"),
        None => "у файла нет расширения".to_owned(),
    })?;
    let target_kind = IMAGE_KINDS
        .iter()
        .find(|candidate| candidate.id == target && candidate.can_encode)
        .ok_or_else(|| format!("формат {target} не поддерживается"))?;
    if target_kind.id == kind.id {
        return Err("формат уже совпадает".to_owned());
    }
    let reader = image::ImageReader::open(src)
        .map_err(|err| format!("не удалось открыть: {err}"))?
        .with_guessed_format()
        .map_err(|err| format!("не удалось определить формат: {err}"))?;
    let img = reader
        .decode()
        .map_err(|err| format!("не удалось прочитать изображение: {err}"))?;
    let bytes = encode(img, target_kind.id)?;
    write_unique(src, target_kind.id, &bytes)
}

fn extension_of(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
}

fn kind_of(path: &Path) -> Option<&'static ImageKind> {
    let ext = extension_of(path)?;
    IMAGE_KINDS
        .iter()
        .find(|kind| kind.exts.contains(&ext.as_str()))
}

/// Encodes `img` into the bytes of `target`, normalising colour types per
/// encoder (JPEG has no alpha, ICO caps at 256 px, …).
fn encode(img: DynamicImage, target: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let (width, height) = (img.width(), img.height());
    let result: image::ImageResult<()> = match target {
        "png" => {
            let rgba = img.to_rgba8();
            ImageEncoder::write_image(
                image::codecs::png::PngEncoder::new(&mut out),
                rgba.as_raw(),
                width,
                height,
                ExtendedColorType::Rgba8,
            )
        }
        "jpg" => {
            let rgb = flatten_white(&img);
            JpegEncoder::new_with_quality(&mut out, 90).encode(
                rgb.as_raw(),
                width,
                height,
                ExtendedColorType::Rgb8,
            )
        }
        "webp" => {
            let rgba = img.to_rgba8();
            WebPEncoder::new_lossless(&mut out).encode(
                rgba.as_raw(),
                width,
                height,
                ExtendedColorType::Rgba8,
            )
        }
        "bmp" => {
            let rgb = img.to_rgb8();
            ImageEncoder::write_image(
                image::codecs::bmp::BmpEncoder::new(&mut out),
                rgb.as_raw(),
                width,
                height,
                ExtendedColorType::Rgb8,
            )
        }
        "gif" => {
            let rgba = img.to_rgba8();
            GifEncoder::new(&mut out).encode(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
        }
        "tiff" => {
            let rgba = img.to_rgba8();
            ImageEncoder::write_image(
                image::codecs::tiff::TiffEncoder::new(Cursor::new(&mut out)),
                rgba.as_raw(),
                width,
                height,
                ExtendedColorType::Rgba8,
            )
        }
        "ico" => {
            // ICO frames top out at 256 px; larger pictures are scaled down
            // keeping their aspect ratio.
            let capped = if width > 256 || height > 256 {
                Some(img.thumbnail(256, 256))
            } else {
                None
            };
            let fitted = capped.as_ref().unwrap_or(&img).to_rgba8();
            let (iw, ih) = fitted.dimensions();
            ImageEncoder::write_image(
                IcoEncoder::new(&mut out),
                fitted.as_raw(),
                iw,
                ih,
                ExtendedColorType::Rgba8,
            )
        }
        "qoi" => {
            let rgba = img.to_rgba8();
            ImageEncoder::write_image(
                image::codecs::qoi::QoiEncoder::new(&mut out),
                rgba.as_raw(),
                width,
                height,
                ExtendedColorType::Rgba8,
            )
        }
        other => return Err(format!("формат {other} не поддерживается")),
    };
    result.map_err(|err| format!("не удалось закодировать: {err}"))?;
    Ok(out)
}

/// Flattens transparency onto white: JPEG cannot store alpha and dropping it
/// would turn such pixels black.
fn flatten_white(img: &DynamicImage) -> image::RgbImage {
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut rgb = image::RgbImage::new(width, height);
    for (src, dst) in rgba.pixels().zip(rgb.pixels_mut()) {
        let alpha = u32::from(src[3]);
        let blend = |channel: u8| -> u8 {
            ((u32::from(channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8
        };
        *dst = image::Rgb([blend(src[0]), blend(src[1]), blend(src[2])]);
    }
    rgb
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
    use std::fs;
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
    fn targets_are_empty_for_folders_and_unknown_files() {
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
        assert!(!targets.contains(&"ppm".to_owned()));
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
        for target in ["png", "jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi"] {
            if target == "png" {
                // The source itself is a png; convert a jpg copy into png below.
                continue;
            }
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
}
