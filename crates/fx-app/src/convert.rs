//! Tauri commands of the built-in converter: which target formats the dragged
//! files share, and the conversion run itself (blocking work off the UI thread).

use std::path::Path;

use serde::Serialize;

/// One file that could not be converted; the rest of the batch still runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertFailure {
    pub path: String,
    pub error: String,
}

/// Result of converting a batch: new file paths plus per-file failures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertReply {
    pub converted: Vec<String>,
    pub failed: Vec<ConvertFailure>,
}

/// Target formats every dragged file can be converted to (display order).
#[tauri::command]
pub fn fx_convert_targets(paths: Vec<String>) -> Vec<String> {
    fx_core::convert_targets(&paths)
}

/// Converts every file into `target`, writing results next to their sources.
#[tauri::command]
pub async fn fx_convert(paths: Vec<String>, target: String) -> Result<ConvertReply, String> {
    tauri::async_runtime::spawn_blocking(move || run_convert(&paths, &target))
        .await
        .map_err(|err| err.to_string())
}

fn run_convert(paths: &[String], target: &str) -> ConvertReply {
    let mut converted = Vec::new();
    let mut failed = Vec::new();
    for path in paths {
        match fx_core::convert_file(Path::new(path), target) {
            Ok(out) => converted.push(out.to_string_lossy().into_owned()),
            Err(error) => failed.push(ConvertFailure {
                path: path.clone(),
                error,
            }),
        }
    }
    ConvertReply { converted, failed }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn write_png(dir: &Path, name: &str) -> PathBuf {
        let path = dir.join(name);
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, 2, 2);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        writer
            .write_image_data(&[255, 0, 0, 255].repeat(4))
            .unwrap();
        drop(writer);
        fs::write(&path, &out).unwrap();
        path
    }

    #[test]
    fn run_convert_keeps_going_past_a_broken_file() {
        let dir = std::env::temp_dir().join(format!(
            "fx-convert-cmd-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let good = write_png(&dir, "good.png");
        let broken = dir.join("broken.png");
        fs::write(&broken, b"broken").unwrap();

        let reply = run_convert(
            &[
                good.to_string_lossy().into_owned(),
                broken.to_string_lossy().into_owned(),
            ],
            "jpg",
        );
        assert_eq!(reply.converted.len(), 1);
        assert!(reply.converted[0].ends_with("good.jpg"));
        assert!(Path::new(&reply.converted[0]).exists());
        assert_eq!(reply.failed.len(), 1);
        assert_eq!(reply.failed[0].path, broken.to_string_lossy());
        assert!(!reply.failed[0].error.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fx_convert_targets_intersects_real_files() {
        let dir = std::env::temp_dir().join(format!(
            "fx-convert-targets-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let png = write_png(&dir, "a.png");
        let targets = fx_convert_targets(vec![png.to_string_lossy().into_owned()]);
        assert!(targets.contains(&"jpg".to_owned()));
        assert!(!targets.contains(&"png".to_owned()));
        assert!(fx_convert_targets(vec!["C:\\".to_owned()]).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
