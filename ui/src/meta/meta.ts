// Folder color preset shared by the UI and validated by fx-meta: only these
// seven values may reach `fx_meta_set_color`. The matching CSS custom
// properties (`--fx-color-*`) live in `app.css`.

/** The preset, in swatch order. */
export const FOLDER_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "gray",
] as const;

export type FolderColor = (typeof FOLDER_COLORS)[number];

/** CSS color value of a preset entry, e.g. `var(--fx-color-red)`. */
export function colorToken(color: string): string {
  return `var(--fx-color-${color})`;
}

/** True when `color` is one of the preset values the backend accepts. */
export function isFolderColor(color: string): color is FolderColor {
  return (FOLDER_COLORS as readonly string[]).includes(color);
}

/** True when the record has anything worth showing in the preview panel. */
export function hasMetaContent(meta: {
  note: string | null;
  color: string | null;
  tags: string[];
}): boolean {
  return (
    (meta.note !== null && meta.note !== "") ||
    meta.color !== null ||
    meta.tags.length > 0
  );
}
