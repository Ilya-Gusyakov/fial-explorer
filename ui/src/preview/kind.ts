// Preview classification: which entries get an image or a text preview.
//
// Extension-driven on purpose — no magic bytes sniffing here; mislabeled files
// simply fall back to "none".

import type { Entry } from "../fs/api";

export type PreviewKind = "image" | "text" | "none";

export const IMAGE_EXTS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "ico",
]);

export const TEXT_EXTS: ReadonlySet<string> = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "rs",
  "py",
  "toml",
  "json",
  "md",
  "txt",
  "css",
  "html",
  "xml",
  "yaml",
  "yml",
  "log",
  "ini",
]);

/** Extension of `name` without the leading dot, lowercase; empty for none. */
function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    // No extension at all: "LICENSE" or a dot-only ".gitignore".
    return "";
  }
  return name.slice(dot + 1).toLowerCase();
}

/** Which preview to show for `entry`; directories and unknown types get none. */
export function previewKind(entry: Entry): PreviewKind {
  if (entry.kind !== "file") {
    return "none";
  }
  const ext = extOf(entry.name);
  if (IMAGE_EXTS.has(ext)) {
    return "image";
  }
  if (TEXT_EXTS.has(ext)) {
    return "text";
  }
  return "none";
}
