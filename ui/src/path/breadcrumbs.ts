// Address-bar crumbs: a path becomes clickable segments so the user can jump
// to any ancestor. Windows paths are drive-rooted ("C:\"), POSIX paths start
// at "/"; trailing and doubled separators are ignored.

export interface Crumb {
  label: string;
  /** Full path to navigate to when this crumb is clicked. */
  path: string;
}

export function splitPath(raw: string): Crumb[] {
  if (raw === "") {
    return [];
  }
  const path = raw.replace(/\//g, "\\").replace(/\\+$/, "");

  // UNC share: "\\server\share\..." (WSL: "\\wsl.localhost\Ubuntu\...").
  const unc = /^\\\\([^\\]+)\\([^\\]+)/.exec(path);
  if (unc !== null) {
    const root = `\\\\${unc[1]}\\${unc[2]}`;
    const crumbs: Crumb[] = [{ label: root, path: root }];
    let acc = root;
    const rest = path.slice(root.length).replace(/^\\+/, "");
    for (const part of rest.split("\\").filter((name) => name !== "")) {
      acc = `${acc}\\${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }

  // Drive-rooted path: "C:" / "C:\..." / "c:"
  const drive = /^([A-Za-z]:)(?:\\|$)/.exec(path);
  if (drive !== null) {
    const letter = drive[1]!;
    const crumbs: Crumb[] = [{ label: letter, path: `${letter}\\` }];
    let acc = `${letter}\\`;
    const rest = path.slice(letter.length).replace(/^\\+/, "");
    for (const part of rest.split("\\").filter((name) => name !== "")) {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }

  // Back to forward slashes for POSIX-style paths; the explorer itself runs
  // on Windows, but the helper stays generic for tests and future platforms.
  const posix = raw.replace(/\\/g, "/");
  const rooted = posix.startsWith("/");
  const parts = posix.split("/").filter((name) => name !== "");
  if (!rooted && parts.length === 0) {
    return [];
  }
  const crumbs: Crumb[] = rooted ? [{ label: "/", path: "/" }] : [];
  let acc = rooted ? "" : "";
  for (const part of parts) {
    acc = `${acc}/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}
