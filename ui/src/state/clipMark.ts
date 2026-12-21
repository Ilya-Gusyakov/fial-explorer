// Clipboard markers for file rows: paths currently in the in-app copy/cut
// buffer get a tinted row and a side bar, like Explorer dims cut items.

export interface ClipBuffer {
  mode: "copy" | "cut";
  paths: string[];
}

/** Windows paths compare case-insensitively, with one separator flavour and
 *  no trailing separator. */
export function normalizeClipPath(path: string): string {
  // A drive root ("C:\") trims down to "C:", which still has to match "C:".
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/** `"copy"`/`"cut"` when `path` sits in the buffer, otherwise `null`. */
export function clipboardMark(path: string, clipboard: ClipBuffer | null): "copy" | "cut" | null {
  if (clipboard === null) {
    return null;
  }
  const target = normalizeClipPath(path);
  for (const candidate of clipboard.paths) {
    if (normalizeClipPath(candidate) === target) {
      return clipboard.mode;
    }
  }
  return null;
}

/** Precomputed normalized set for O(1) lookups inside long virtual lists. */
export function clipboardPathSet(clipboard: ClipBuffer | null): Set<string> {
  if (clipboard === null) {
    return new Set();
  }
  return new Set(clipboard.paths.map(normalizeClipPath));
}
