// Which vector icon the file list draws for a file name.
//
// Folders always get the folder icon; system file types have their own vector
// glyphs (executable, library, installer, shortcut); every other file is shown
// with the icon of the application Windows associates with it.

export type FileIconKind =
  | "executable"
  | "library"
  | "installer"
  | "shortcut"
  | "generic";

const EXECUTABLE = new Set(["exe", "com", "bat", "cmd", "ps1", "scr"]);
const LIBRARY = new Set(["dll", "ocx", "sys", "drv"]);
const INSTALLER = new Set(["msi", "msix", "appx", "msu"]);
const SHORTCUT = new Set(["lnk", "url"]);

/** Vector icon category for a file name; "generic" means "ask the shell". */
export function fileIconKind(name: string): FileIconKind {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) {
    return "generic";
  }
  const ext = name.slice(dot + 1).toLowerCase();
  if (EXECUTABLE.has(ext)) {
    return "executable";
  }
  if (LIBRARY.has(ext)) {
    return "library";
  }
  if (INSTALLER.has(ext)) {
    return "installer";
  }
  if (SHORTCUT.has(ext)) {
    return "shortcut";
  }
  return "generic";
}
