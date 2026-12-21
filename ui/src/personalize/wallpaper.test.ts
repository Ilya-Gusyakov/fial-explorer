import { describe, expect, it } from "vitest";

import type { WeWallpaper } from "../fs/api";
import { resolveWallpaper } from "./wallpaper";

const LIB: WeWallpaper[] = [
  {
    id: "111",
    title: "Winter fox",
    kind: "video",
    video: "C:\\ws\\111\\fox.mp4",
    preview: "C:\\ws\\111\\preview.jpg",
  },
  {
    id: "222",
    title: "Mountain Fog",
    kind: "scene",
    video: null,
    preview: "C:\\ws\\222\\preview.jpg",
  },
  { id: "333", title: "Broken", kind: "video", video: null, preview: null },
];

const base = { path: "", blur: 0, dim: 0.3, weId: "", fit: "auto" as const };

describe("resolveWallpaper", () => {
  it("plays video Wallpaper Engine items live with a poster", () => {
    expect(resolveWallpaper({ ...base, weId: "111" }, LIB)).toEqual({
      path: "C:\\ws\\111\\fox.mp4",
      kind: "video",
      poster: "C:\\ws\\111\\preview.jpg",
    });
  });

  it("uses the preview picture for scene and web items", () => {
    expect(resolveWallpaper({ ...base, weId: "222" }, LIB)).toEqual({
      path: "C:\\ws\\222\\preview.jpg",
      kind: "image",
      poster: null,
    });
  });

  it("falls back to the picked file when the item is missing or empty", () => {
    expect(
      resolveWallpaper({ ...base, weId: "999", path: "D:\\bg.png" }, LIB),
    ).toEqual({ path: "D:\\bg.png", kind: "image", poster: null });
    expect(
      resolveWallpaper({ ...base, weId: "333", path: "D:\\bg.png" }, LIB),
    ).toEqual({ path: "D:\\bg.png", kind: "image", poster: null });
  });

  it("uses the picked file without a WE id and returns null when nothing is set", () => {
    expect(resolveWallpaper({ ...base, path: "D:\\bg.png" }, LIB)).toEqual({
      path: "D:\\bg.png",
      kind: "image",
      poster: null,
    });
    expect(resolveWallpaper(base, LIB)).toBeNull();
    expect(resolveWallpaper({ ...base, weId: "111" }, [])).toBeNull();
  });
});
