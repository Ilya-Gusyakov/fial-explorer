// Personalization: user-tunable colours and glass density on top of the theme.
//
// Settings are plain values persisted in the config (`personalize`), turned
// into CSS custom properties on <html> so the stylesheet keeps owning the look
// and only the tokens change.

import type { WallpaperFit } from "./fit";

/** Pseudo-path of the personalization tab (no directory listing behind it). */
export const PERSONALIZE_PATH = "@personalize";

export interface PersonalizeSettings {
  /** Accent colour (selection bars, active tab, focus). */
  accent: string;
  /** Text on top of the accent colour. */
  accentFg: string;
  /** Main text colour. */
  fg: string;
  /** Secondary text colour. */
  muted: string;
  /** Flat tint of the window over the desktop. */
  windowTint: string;
  /** Opacity of that tint (0..1, higher = less transparent). */
  windowOpacity: number;
  /** Glass tint of the floating panels (toolbar, sidebar, preview). */
  panelTint: string;
  /** Opacity of the panel glass (0..1). */
  panelOpacity: number;
  /** Animation intensity (0 = off, up to 1 = full). */
  motion: number;
  /** Folder icon colour. */
  folderIcon: string;
  /** Generic file icon colour. */
  fileIcon: string;
  /** Path of a home-dashboard wallpaper image; empty = none. */
  wallpaper: string;
  /** Wallpaper blur radius in px (0..24). */
  wallpaperBlur: number;
  /** Wallpaper darkening overlay opacity (0..0.9). */
  wallpaperDim: number;
  /** Frosted acrylic veil over the wallpaper (0 = off, 1 = strongest). */
  acrylic: number;
  /** Selected Wallpaper Engine workshop id (empty = use `wallpaper` file). */
  weId: string;
  /** How the picture is scaled to the window: auto / cover / fit. */
  wallpaperFit: WallpaperFit;
}

/** Home-dashboard wallpaper slice of the personalization settings. */
export interface WallpaperSettings {
  path: string;
  blur: number;
  dim: number;
  weId: string;
  fit: WallpaperFit;
}

/** Picks the wallpaper fields out of the full personalization settings. */
export function wallpaperOf(settings: PersonalizeSettings): WallpaperSettings {
  return {
    path: settings.wallpaper,
    blur: settings.wallpaperBlur,
    dim: settings.wallpaperDim,
    weId: settings.weId,
    fit: settings.wallpaperFit,
  };
}

export const DEFAULT_PERSONALIZE: PersonalizeSettings = {
  accent: "#dfe7ea",
  accentFg: "#0b1a1f",
  fg: "#eef6f4",
  muted: "#9ab5b2",
  windowTint: "#1c262c",
  windowOpacity: 0.65,
  panelTint: "#141e24",
  panelOpacity: 0.4,
  motion: 1,
  folderIcon: "#c8d3d8",
  fileIcon: "#9ab5b2",
  wallpaper: "",
  wallpaperBlur: 0,
  wallpaperDim: 0.35,
  acrylic: 0,
  weId: "",
  wallpaperFit: "auto",
};

/**
 * `backdrop-filter` of the acrylic veil for a 0..1 strength: the blur and
 * saturation grow with the slider; null when the veil is off.
 */
export function acrylicFilter(strength: number): string | null {
  const value = clamp(strength, 0, 1);
  if (value <= 0.01) {
    return null;
  }
  const blur = 6 + value * 26;
  const saturate = 120 + value * 80;
  return `blur(${blur.toFixed(1)}px) saturate(${saturate.toFixed(0)}%)`;
}

/**
 * `backdrop-filter` of the home veil on the lower half: the wallpaper blur
 * setting plus the acrylic blur (when acrylic is on), saturate only for the
 * acrylic part. `null` when nothing blurs the lower half at all.
 */
export function veilFilter(baseBlur: number, acrylic: number): string | null {
  const a = clamp(acrylic, 0, 1);
  const b = clamp(baseBlur, 0, 24);
  const acrylicOn = a > 0.01;
  const blur = b + (acrylicOn ? 6 + a * 26 : 0);
  if (blur <= 0.01) {
    return null;
  }
  const saturate = acrylicOn ? 120 + a * 80 : 100;
  return `blur(${blur.toFixed(1)}px) saturate(${saturate.toFixed(0)}%)`;
}

/** Tint opacity (0..1) of the acrylic veil for a 0..1 strength. */
export function acrylicTint(strength: number): number {
  const value = clamp(strength, 0, 1);
  if (value <= 0.01) {
    return 0;
  }
  return 0.05 + value * 0.17;
}

const COLOR_KEYS = [
  "accent",
  "accentFg",
  "fg",
  "muted",
  "windowTint",
  "panelTint",
  "folderIcon",
  "fileIcon",
] as const;

const OPACITY_RANGES: Record<"windowOpacity" | "panelOpacity", [number, number]> = {
  windowOpacity: [0.2, 0.95],
  panelOpacity: [0.1, 0.9],
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/** `#rrggbb` → [r, g, b]; null for anything else. */
export function hexToRgb(hex: string): [number, number, number] | null {
  if (!HEX.test(hex)) {
    return null;
  }
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Parses stored settings (strings or numbers), falling back to defaults per field. */
export function normalizeSettings(raw: unknown): PersonalizeSettings {
  const source =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const settings: PersonalizeSettings = { ...DEFAULT_PERSONALIZE };

  for (const key of COLOR_KEYS) {
    const value = source[key];
    if (typeof value === "string" && HEX.test(value)) {
      settings[key] = value.toLowerCase();
    }
  }

  for (const key of ["windowOpacity", "panelOpacity"] as const) {
    const value = source[key];
    const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
    if (Number.isFinite(parsed)) {
      const [min, max] = OPACITY_RANGES[key];
      settings[key] = clamp(parsed, min, max);
    }
  }

  const motionValue = source.motion;
  const parsedMotion =
    typeof motionValue === "number" ? motionValue : Number.parseFloat(String(motionValue ?? ""));
  if (Number.isFinite(parsedMotion)) {
    settings.motion = clamp(parsedMotion, 0, 1);
  }

  if (typeof source.wallpaper === "string") {
    settings.wallpaper = source.wallpaper.trim();
  }
  if (typeof source.weId === "string") {
    settings.weId = source.weId.trim();
  }
  if (
    source.wallpaperFit === "auto" ||
    source.wallpaperFit === "cover" ||
    source.wallpaperFit === "fit"
  ) {
    settings.wallpaperFit = source.wallpaperFit;
  }
  for (const [key, min, max] of [
    ["wallpaperBlur", 0, 24],
    ["wallpaperDim", 0, 0.9],
    ["acrylic", 0, 1],
  ] as const) {
    const value = source[key];
    const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
    if (Number.isFinite(parsed)) {
      settings[key] = clamp(parsed, min, max);
    }
  }

  return settings;
}

/** Maps the 0..1 animation slider to the `<html data-motion>` mode. */
export function motionMode(motion: number): "off" | "subtle" | "full" {
  if (motion <= 0.05) {
    return "off";
  }
  if (motion <= 0.55) {
    return "subtle";
  }
  return "full";
}

/** CSS custom properties for the settings (written on <html>). */
export function settingsTokens(settings: PersonalizeSettings): Record<string, string> {
  const panel = hexToRgb(settings.panelTint) ?? [20, 30, 36];
  return {
    "--fx-accent": settings.accent,
    "--fx-accent-fg": settings.accentFg,
    "--fx-fg": settings.fg,
    "--fx-muted": settings.muted,
    "--fx-window-tint": settings.windowTint,
    "--fx-window-opacity": String(settings.windowOpacity),
    "--fx-panel-bg": `rgba(${panel[0]}, ${panel[1]}, ${panel[2]}, ${settings.panelOpacity})`,
    "--fx-icon-folder": settings.folderIcon,
    "--fx-icon-file": settings.fileIcon,
  };
}

/** Flat string record for persisting in the config. */
export function settingsToRecord(settings: PersonalizeSettings): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) {
    out[key] = String(value);
  }
  return out;
}

/** Writes the settings onto <html> as CSS variables. */
export function applyPersonalize(settings: PersonalizeSettings): void {
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(settingsTokens(settings))) {
    style.setProperty(name, value);
  }
  document.documentElement.dataset.motion = motionMode(settings.motion);
}
