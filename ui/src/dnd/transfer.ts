// Rules for dragging entries onto a folder: whether the drop is allowed,
// which paths actually transfer (no-ops dropped) and whether it copies or
// moves. Pure path logic, shared by file rows, tabs and the sidebar.

export type TransferMode = "copy" | "move";

/** Path with forward slashes turned into backslashes. */
export function normalizeSlashes(path: string): string {
  return path.replace(/\//g, "\\");
}

/** Volume root of a path: `c:\`, `\\server\share` or the path of a relative
 * path, lowercased for comparisons. */
export function rootOf(path: string): string {
  const p = normalizeSlashes(path);
  const drive = /^([A-Za-z]:)(\\|$)/.exec(p);
  if (drive !== null) {
    return `${drive[1]?.toLowerCase()}\\`;
  }
  const unc = /^\\\\([^\\]+)\\([^\\]+)/.exec(p);
  if (unc !== null) {
    return `\\\\${unc[1]?.toLowerCase()}\\${unc[2]?.toLowerCase()}`;
  }
  return p.toLowerCase();
}

/** Parent directory of a path, or null for a volume root. */
export function parentDir(path: string): string | null {
  const p = normalizeSlashes(path).replace(/\\+$/, "");
  if (p === "" || /^[A-Za-z]:$/.test(p) || /^\\\\[^\\]+\\[^\\]+$/.test(p)) {
    return null;
  }
  const cut = p.lastIndexOf("\\");
  if (cut <= 0) {
    return null;
  }
  const parent = p.slice(0, cut);
  // "C:" alone is drive-relative; the root is "C:\".
  if (parent.length === 2 && parent[1] === ":") {
    return `${parent}\\`;
  }
  return parent;
}

function comparable(path: string): string {
  return normalizeSlashes(path).replace(/\\+$/, "").toLowerCase();
}

/** True when `dst` is `src` itself or lies inside it (folder into itself). */
export function isInsideOrSame(src: string, dst: string): boolean {
  const from = comparable(src);
  const to = comparable(dst);
  return to === from || to.startsWith(`${from}\\`);
}

/** Paths worth transferring into `dst`: skips ones already directly inside
 * (a drag within the same folder would be a no-op). */
export function droppablePaths(paths: string[], dst: string): string[] {
  return paths.filter((path) => {
    const parent = parentDir(path);
    return parent === null || comparable(parent) !== comparable(dst);
  });
}

/** A drop is allowed when `dst` is not inside any dragged folder and at
 * least one source would actually move somewhere. */
export function canDropInto(paths: string[], dst: string): boolean {
  if (dst === "" || paths.length === 0) {
    return false;
  }
  if (paths.some((path) => isInsideOrSame(path, dst))) {
    return false;
  }
  return droppablePaths(paths, dst).length > 0;
}

/** Copy or move: Ctrl copies, Shift moves, otherwise the same volume moves
 * and a different volume copies (Explorer's default). */
export function transferMode(
  paths: string[],
  dst: string,
  ctrl: boolean,
  shift: boolean,
): TransferMode {
  if (ctrl) {
    return "copy";
  }
  if (shift) {
    return "move";
  }
  const first = paths[0];
  if (first === undefined) {
    return "copy";
  }
  return rootOf(first) === rootOf(dst) ? "move" : "copy";
}
