// Preview classification: which entries get an image or a text preview.
//
// Extension-driven on purpose — no magic bytes sniffing here; mislabeled files
// simply fall back to "none".

import type { Entry } from "../fs/api";

export type PreviewKind = "image" | "text" | "pdf" | "docx" | "none";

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

/** Rendered by the webview's own PDF viewer (iframe over the asset URL). */
export const PDF_EXTS: ReadonlySet<string> = new Set(["pdf"]);

/** Office documents rendered as paged HTML (the backend extracts the markup). */
export const DOCX_EXTS: ReadonlySet<string> = new Set(["docx"]);

export const TEXT_EXTS: ReadonlySet<string> = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "pyw",
  "toml",
  "json",
  "jsonc",
  "json5",
  "md",
  "markdown",
  "txt",
  "text",
  "css",
  "scss",
  "sass",
  "less",
  "styl",
  "html",
  "htm",
  "xhtml",
  "vue",
  "svelte",
  "astro",
  "xml",
  "xaml",
  "plist",
  "svgz",
  "yaml",
  "yml",
  "log",
  "ini",
  "cfg",
  "conf",
  "properties",
  "env",
  "csv",
  "tsv",
  // C / C++ / C# and other compiled languages
  "c",
  "h",
  "cc",
  "cpp",
  "cxx",
  "c++",
  "hh",
  "hpp",
  "hxx",
  "inl",
  "cs",
  "fs",
  "fsx",
  "vb",
  "java",
  "kt",
  "kts",
  "scala",
  "groovy",
  "gradle",
  "swift",
  "m",
  "mm",
  "go",
  "rb",
  "php",
  "pl",
  "pm",
  "lua",
  "r",
  "dart",
  "zig",
  "nim",
  "d",
  "pas",
  "sol",
  "ex",
  "exs",
  "erl",
  "hrl",
  "clj",
  "cljs",
  "hs",
  "ml",
  "mli",
  "asm",
  "s",
  "v",
  "sv",
  "vhd",
  "vhdl",
  // shells, queries, build and config
  "sh",
  "bash",
  "zsh",
  "fish",
  "bat",
  "cmd",
  "ps1",
  "psm1",
  "sql",
  "graphql",
  "gql",
  "proto",
  "cmake",
  "mk",
  "make",
  "tex",
  "bib",
  "rst",
  "adoc",
  "tf",
  "hcl",
  "nix",
  "lock",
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
  if (PDF_EXTS.has(ext)) {
    return "pdf";
  }
  if (DOCX_EXTS.has(ext)) {
    return "docx";
  }
  if (TEXT_EXTS.has(ext)) {
    return "text";
  }
  return "none";
}
