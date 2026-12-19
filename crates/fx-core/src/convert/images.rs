//! Raster image codecs and SVG rendering for the converter.
//!
//! Raster formats go through the `image` crate; SVG/SVGZ is rasterised with
//! `resvg` (system fonts loaded for `<text>`) and then encoded like any other
//! picture.

use std::io::Cursor;
use std::sync::OnceLock;

use image::codecs::gif::GifEncoder;
use image::codecs::ico::IcoEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::webp::WebPEncoder;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, RgbImage, RgbaImage};

/// Raster formats the converter can write, in the order target slices are
/// offered.
pub(crate) const ENCODE_RASTER: &[&str] =
    &["png", "jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi"];

/// Raster formats the converter can read: the encodable ones plus decode-only
/// TGA and netpbm.
pub(crate) const DECODE_RASTER: &[&str] = &[
    "png", "jpg", "webp", "bmp", "gif", "tiff", "ico", "qoi", "tga", "pnm",
];

fn image_format(kind: &str) -> Option<ImageFormat> {
    Some(match kind {
        "png" => ImageFormat::Png,
        "jpg" => ImageFormat::Jpeg,
        "webp" => ImageFormat::WebP,
        "bmp" => ImageFormat::Bmp,
        "gif" => ImageFormat::Gif,
        "tiff" => ImageFormat::Tiff,
        "ico" => ImageFormat::Ico,
        "qoi" => ImageFormat::Qoi,
        "tga" => ImageFormat::Tga,
        "pnm" => ImageFormat::Pnm,
        _ => return None,
    })
}

/// Decodes raster bytes of a known source format (the extension picked the
/// decoder; content sniffing would miss TGA, which has no magic bytes).
pub(crate) fn decode_raster(kind: &str, bytes: &[u8]) -> Result<DynamicImage, String> {
    let format = image_format(kind).ok_or_else(|| format!("формат {kind} не поддерживается"))?;
    image::ImageReader::with_format(Cursor::new(bytes), format)
        .decode()
        .map_err(|err| format!("не удалось прочитать изображение: {err}"))
}

/// Encodes `img` into the bytes of a raster `target`, normalising colour types
/// per encoder (JPEG has no alpha, ICO caps at 256 px, …).
pub(crate) fn encode_raster(img: DynamicImage, target: &str) -> Result<Vec<u8>, String> {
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
fn flatten_white(img: &DynamicImage) -> RgbImage {
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut rgb = RgbImage::new(width, height);
    for (src, dst) in rgba.pixels().zip(rgb.pixels_mut()) {
        let alpha = u32::from(src[3]);
        let blend = |channel: u8| -> u8 {
            ((u32::from(channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8
        };
        *dst = image::Rgb([blend(src[0]), blend(src[1]), blend(src[2])]);
    }
    rgb
}

/// Longest side allowed for a rendered SVG (a 16384² pixmap is ~1 GiB).
const MAX_SVG_SIDE: u32 = 8192;

/// Rasterises an SVG (or gzip-compressed SVGZ — usvg detects the gzip magic,
/// so `.svgz` content saved as `.svg` still works) and encodes the picture
/// into the raster `target` format.
pub(crate) fn render_svg(source: &[u8], target: &str) -> Result<Vec<u8>, String> {
    // System fonts are loaded lazily, once per process, only when the SVG
    // actually contains text.
    static FONTS: OnceLock<resvg::usvg::FontdbResolver> = OnceLock::new();
    let resolvers = resvg::usvg::Resolvers {
        font: FONTS.get_or_init(resvg::usvg::FontdbResolver::system),
        ..Default::default()
    };
    let options = resvg::usvg::Options::default();
    let tree = resvg::usvg::Tree::from_data(source, &options, &resolvers)
        .map_err(|err| format!("не удалось разобрать SVG: {err}"))?;
    let size = tree.size().to_int_size();
    let (width, height) = (size.width(), size.height());
    if width == 0 || height == 0 {
        return Err("SVG нулевого размера".to_owned());
    }
    if width > MAX_SVG_SIDE || height > MAX_SVG_SIDE {
        return Err(format!(
            "SVG слишком большой: {width}×{height} (максимум {MAX_SVG_SIDE} по стороне)"
        ));
    }
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)
        .ok_or_else(|| "не удалось выделить холст для SVG".to_owned())?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::default(),
        &mut pixmap.as_mut(),
    );
    // resvg renders premultiplied alpha; image encoders expect straight alpha.
    let pixels = pixmap.take_demultiplied();
    let image = RgbaImage::from_raw(width, height, pixels)
        .ok_or_else(|| "не удалось прочитать отрисованный SVG".to_owned())?;
    encode_raster(DynamicImage::ImageRgba8(image), target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn svg_renders_to_png_with_transparent_background() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="2" height="2" fill="#ff0000"/></svg>"##;
        let png = render_svg(svg, "png").unwrap();
        let decoded = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(decoded.dimensions(), (4, 4));
        assert_eq!(*decoded.get_pixel(0, 0), Rgba([255, 0, 0, 255]));
        assert_eq!(decoded.get_pixel(3, 3)[3], 0);
    }

    #[test]
    fn svg_renders_through_opaque_encoders() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><rect width="16" height="8" fill="#00ff00"/></svg>"##;
        let jpg = render_svg(svg, "jpg").unwrap();
        let decoded = image::load_from_memory(&jpg).unwrap().to_rgb8();
        assert_eq!(decoded.dimensions(), (16, 8));
        let pixel = decoded.get_pixel(8, 4).0;
        assert!(
            pixel[1] > 200 && pixel[0] < 80 && pixel[2] < 80,
            "{pixel:?}"
        );
    }

    #[test]
    fn gzipped_svgz_is_recognised_by_magic() {
        use std::io::Write;
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="#0000ff"/></svg>"##;
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(svg).unwrap();
        let gz = encoder.finish().unwrap();
        let png = render_svg(&gz, "png").unwrap();
        let decoded = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(*decoded.get_pixel(1, 1), Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn broken_and_oversized_svgs_are_rejected() {
        assert!(render_svg(b"not svg", "png").unwrap_err().contains("SVG"));
        let huge = br##"<svg xmlns="http://www.w3.org/2000/svg" width="9000" height="10"></svg>"##;
        assert!(
            render_svg(huge, "png")
                .unwrap_err()
                .contains("слишком большой")
        );
    }

    #[test]
    fn tga_and_pnm_decode_by_kind() {
        // A 2×2 uncompressed 24-bit TGA: header (18 bytes) then BGR pixels.
        let mut tga = vec![0u8, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0];
        for _ in 0..4 {
            tga.extend_from_slice(&[0, 0, 255]); // red in BGR
        }
        let img = decode_raster("tga", &tga).unwrap().to_rgb8();
        assert_eq!(img.dimensions(), (2, 2));
        assert_eq!(img.get_pixel(0, 0).0, [255, 0, 0]);

        let pgm = b"P5\n2 2\n255\n\x00\x80\xff\x40";
        let img = decode_raster("pnm", pgm).unwrap().to_luma8();
        assert_eq!(img.dimensions(), (2, 2));
        assert_eq!(img.get_pixel(0, 0).0, [0]);
    }
}
