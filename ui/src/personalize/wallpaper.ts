// Resolves the wallpaper settings into what the app actually draws: a chosen
// Wallpaper Engine workshop item (live video or its preview picture) or a
// picked image/video file.

import type { WeWallpaper } from "../fs/api";
import type { WallpaperSettings } from "./personalize";

export interface ResolvedWallpaper {
  path: string;
  kind: "image" | "video";
  /** Preview picture to use as poster / fallback for a video. */
  poster: string | null;
}

export function resolveWallpaper(
  settings: WallpaperSettings,
  library: WeWallpaper[],
): ResolvedWallpaper | null {
  if (settings.weId !== "") {
    const item = library.find((entry) => entry.id === settings.weId);
    if (item !== undefined) {
      if (item.kind === "video" && item.video !== null) {
        return { path: item.video, kind: "video", poster: item.preview };
      }
      if (item.preview !== null) {
        return { path: item.preview, kind: "image", poster: null };
      }
    }
  }
  if (settings.path !== "") {
    return { path: settings.path, kind: "image", poster: null };
  }
  return null;
}
