import { describe, expect, it } from "vitest";

import {
  DEFAULT_PERSONALIZE,
  PERSONALIZE_PATH,
  acrylicFilter,
  acrylicTint,
  hexToRgb,
  motionMode,
  normalizeSettings,
  settingsTokens,
  veilFilter,
  wallpaperOf,
} from "./personalize";
import { resolveWallpaper } from "./wallpaper";

describe("personalize settings", () => {
  it("uses the glass-clear look as defaults", () => {
    expect(DEFAULT_PERSONALIZE.accent).toBe("#dfe7ea");
    expect(DEFAULT_PERSONALIZE.windowTint).toBe("#1c262c");
    expect(DEFAULT_PERSONALIZE.windowOpacity).toBe(0.65);
    expect(PERSONALIZE_PATH).toBe("@personalize");
  });

  it("parses hex colours to rgb triplets", () => {
    expect(hexToRgb("#1c262c")).toEqual([28, 38, 44]);
    expect(hexToRgb("#ffffff")).toEqual([255, 255, 255]);
  });

  it("builds CSS variables from the settings", () => {
    const tokens = settingsTokens({ ...DEFAULT_PERSONALIZE, accent: "#ff8800" });
    expect(tokens["--fx-accent"]).toBe("#ff8800");
    expect(tokens["--fx-window-tint"]).toBe("#1c262c");
    expect(tokens["--fx-window-opacity"]).toBe("0.65");
    expect(tokens["--fx-panel-bg"]).toBe("rgba(20, 30, 36, 0.4)");
    expect(tokens["--fx-icon-folder"]).toBe("#c8d3d8");
  });

  it("normalizes partial or broken stored values to defaults", () => {
    const settings = normalizeSettings({
      accent: "#123456",
      windowOpacity: "0.8",
      panelOpacity: 5,
      fg: "not-a-color",
      extra: "ignored",
    });
    expect(settings.accent).toBe("#123456");
    expect(settings.windowOpacity).toBe(0.8);
    expect(settings.panelOpacity).toBe(0.9);
    expect(settings.fg).toBe(DEFAULT_PERSONALIZE.fg);
  });

  it("treats a missing stored object as defaults", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_PERSONALIZE);
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_PERSONALIZE);
  });

  it("parses and clamps the motion intensity", () => {
    expect(normalizeSettings({}).motion).toBe(1);
    expect(normalizeSettings({ motion: "0.5" }).motion).toBe(0.5);
    expect(normalizeSettings({ motion: 7 }).motion).toBe(1);
    expect(normalizeSettings({ motion: -3 }).motion).toBe(0);
    expect(normalizeSettings({ motion: "nope" }).motion).toBe(1);
  });

  it("normalizes the home wallpaper fields and clamps its sliders", () => {
    const defaults = normalizeSettings({});
    expect(defaults.wallpaper).toBe("");
    expect(defaults.wallpaperBlur).toBe(0);
    expect(defaults.wallpaperDim).toBe(0.35);

    const custom = normalizeSettings({
      wallpaper: "  C:\\\\Pics\\\\sky.png ",
      wallpaperBlur: 99,
      wallpaperDim: "0.5",
    });
    expect(custom.wallpaper).toBe("C:\\\\Pics\\\\sky.png");
    expect(custom.wallpaperBlur).toBe(24);
    expect(custom.wallpaperDim).toBe(0.5);

    const broken = normalizeSettings({
      wallpaper: 42,
      wallpaperBlur: "nope",
      wallpaperDim: -1,
    });
    expect(broken.wallpaper).toBe("");
    expect(broken.wallpaperBlur).toBe(0);
    expect(broken.wallpaperDim).toBe(0);

    expect(
      wallpaperOf({ ...DEFAULT_PERSONALIZE, wallpaper: "D:\\bg.jpg", wallpaperBlur: 10, wallpaperDim: 0.2 }),
    ).toEqual({ path: "D:\\bg.jpg", blur: 10, dim: 0.2, weId: "", fit: "auto" });
    expect(normalizeSettings({ weId: "  12345 " }).weId).toBe("12345");
    expect(normalizeSettings({ weId: 7 }).weId).toBe("");
    expect(normalizeSettings({}).wallpaperFit).toBe("auto");
    expect(normalizeSettings({ wallpaperFit: "fit" }).wallpaperFit).toBe("fit");
    expect(normalizeSettings({ wallpaperFit: "cover" }).wallpaperFit).toBe("cover");
    expect(normalizeSettings({ wallpaperFit: "stretch" }).wallpaperFit).toBe("auto");
    expect(
      resolveWallpaper(
        { path: "", blur: 0, dim: 0.3, weId: "12345", fit: "auto" },
        [
          {
            id: "12345",
            title: "Scene",
            kind: "scene",
            video: null,
            preview: "C:\\ws\\p.jpg",
          },
        ],
      ),
    ).toEqual({ path: "C:\\ws\\p.jpg", kind: "image", poster: null });
  });

  it("parses and clamps the acrylic veil strength", () => {
    expect(normalizeSettings({}).acrylic).toBe(0);
    expect(normalizeSettings({ acrylic: "0.5" }).acrylic).toBe(0.5);
    expect(normalizeSettings({ acrylic: 7 }).acrylic).toBe(1);
    expect(normalizeSettings({ acrylic: -3 }).acrylic).toBe(0);
    expect(normalizeSettings({ acrylic: "nope" }).acrylic).toBe(0);
  });

  it("builds the acrylic filter and tint from the strength", () => {
    expect(acrylicFilter(0)).toBeNull();
    expect(acrylicFilter(0.01)).toBeNull();
    expect(acrylicFilter(0.5)).toBe("blur(19.0px) saturate(160%)");
    expect(acrylicFilter(1)).toBe("blur(32.0px) saturate(200%)");
    expect(acrylicFilter(5)).toBe("blur(32.0px) saturate(200%)");
    expect(acrylicTint(0)).toBe(0);
    expect(acrylicTint(0.5)).toBeCloseTo(0.135, 5);
    expect(acrylicTint(2)).toBeCloseTo(0.22, 5);
  });

  it("combines the wallpaper blur and the acrylic strength for the lower-half veil", () => {
    expect(veilFilter(0, 0)).toBeNull();
    expect(veilFilter(0.5, 0)).toBe("blur(0.5px) saturate(100%)");
    expect(veilFilter(0, 0.5)).toBe("blur(19.0px) saturate(160%)");
    expect(veilFilter(13, 0.05)).toBe("blur(20.3px) saturate(124%)");
    expect(veilFilter(30, 1)).toBe("blur(56.0px) saturate(200%)");
  });

  it("maps motion values to full, subtle and off modes", () => {
    expect(motionMode(1)).toBe("full");
    expect(motionMode(0.6)).toBe("full");
    expect(motionMode(0.5)).toBe("subtle");
    expect(motionMode(0.2)).toBe("subtle");
    expect(motionMode(0.05)).toBe("off");
    expect(motionMode(0)).toBe("off");
  });
});
