import { describe, expect, it } from "vitest";

import {
  DEFAULT_PERSONALIZE,
  PERSONALIZE_PATH,
  hexToRgb,
  motionMode,
  normalizeSettings,
  settingsTokens,
} from "./personalize";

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

  it("maps motion values to full, subtle and off modes", () => {
    expect(motionMode(1)).toBe("full");
    expect(motionMode(0.6)).toBe("full");
    expect(motionMode(0.5)).toBe("subtle");
    expect(motionMode(0.2)).toBe("subtle");
    expect(motionMode(0.05)).toBe("off");
    expect(motionMode(0)).toBe("off");
  });
});
