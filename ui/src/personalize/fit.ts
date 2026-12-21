// Wallpaper scaling: decides whether the picture fills the window (cover,
// cropped) or is fitted at its own resolution over a blurred backdrop so
// small images (Steam previews, screenshots) never turn into pixels.

export type WallpaperFit = "auto" | "cover" | "fit";

export interface Size {
  width: number;
  height: number;
}

/** Cover upscales the picture by more than this → pixels become visible. */
export const UPSCALE_LIMIT = 1.25;

/**
 * Effective mode for the current picture:
 * - `cover` always fills the window;
 * - `fit` shows the whole picture, never larger than its own pixels (the
 *   rest is filled by a blurred copy);
 * - `auto` picks `fit` only when filling would upscale the image beyond
 *   `UPSCALE_LIMIT`, otherwise `cover`.
 * Video wallpapers always use `cover` (they are high resolution and a
 * blurred second decoder would be wasteful); an unknown size stays `cover`
 * until the picture reports its dimensions.
 */
export function wallpaperFitMode(
  fit: WallpaperFit,
  natural: Size | null,
  viewport: Size,
  kind: "image" | "video" = "image",
): "cover" | "fit" {
  if (kind === "video") {
    return "cover";
  }
  if (fit === "cover") {
    return "cover";
  }
  if (fit === "fit") {
    return "fit";
  }
  if (
    natural === null ||
    natural.width <= 0 ||
    natural.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return "cover";
  }
  const scale = Math.max(
    viewport.width / natural.width,
    viewport.height / natural.height,
  );
  return scale > UPSCALE_LIMIT ? "fit" : "cover";
}
