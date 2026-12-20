// Personalization: user-tunable colours and glass density on top of the theme.
//
// Settings are plain values persisted in the config (`personalize`), turned
// into CSS custom properties on <html> so the stylesheet keeps owning the look
// and only the tokens change.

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
  /** Opacity of that flat tint (0..1, higher = less transparent). */
  windowOpacity: number;
  /** Native acrylic (blurred desktop) behind the window instead of a flat tint. */
  acrylic: boolean;
  /** Opacity of the tint veil over the blurred acrylic (0..1, higher = more matte). */
  matte: number;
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
}

export const DEFAULT_PERSONALIZE: PersonalizeSettings = {
  accent: "#dfe7ea",
  accentFg: "#0b1a1f",
  fg: "#eef6f4",
  muted: "#9ab5b2",
  windowTint: "#1c262c",
  windowOpacity: 0.65,
  acrylic: true,
  matte: 0.35,
  panelTint: "#141e24",
  panelOpacity: 0.4,
  motion: 1,
  folderIcon: "#c8d3d8",
  fileIcon: "#9ab5b2",
};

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

const OPACITY_RANGES: Record<"windowOpacity" | "panelOpacity" | "matte", [number, number]> = {
  windowOpacity: [0.2, 0.95],
  panelOpacity: [0.1, 0.9],
  matte: [0, 1],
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

  for (const key of ["windowOpacity", "panelOpacity", "matte"] as const) {
    const value = source[key];
    const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
    if (Number.isFinite(parsed)) {
      const [min, max] = OPACITY_RANGES[key];
      settings[key] = clamp(parsed, min, max);
    }
  }

  const acrylicValue = source.acrylic;
  if (typeof acrylicValue === "boolean") {
    settings.acrylic = acrylicValue;
  } else if (acrylicValue !== undefined) {
    const text = String(acrylicValue).trim().toLowerCase();
    if (text === "true" || text === "1") {
      settings.acrylic = true;
    } else if (text === "false" || text === "0") {
      settings.acrylic = false;
    }
  }

  const motionValue = source.motion;
  const parsedMotion =
    typeof motionValue === "number" ? motionValue : Number.parseFloat(String(motionValue ?? ""));
  if (Number.isFinite(parsedMotion)) {
    settings.motion = clamp(parsedMotion, 0, 1);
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
    "--fx-matte": String(settings.matte),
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
  document.documentElement.dataset.acrylic = settings.acrylic ? "on" : "off";
}
