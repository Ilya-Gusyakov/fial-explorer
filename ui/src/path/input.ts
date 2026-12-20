// Address-bar input rules: the path typed by hand is forgiving about stray
// quotes and accepts a `~` shortcut for the user's home folder.

/** Cleans a path typed into the address bar. Returns "" when nothing is left. */
export function normalizePathInput(raw: string, homePath: string | null = null): string {
  let text = raw.trim();
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      text = text.slice(1, -1).trim();
    }
  }
  if (homePath !== null && homePath !== "") {
    if (text === "~") {
      return homePath;
    }
    if (text.startsWith("~/") || text.startsWith("~\\")) {
      const root = homePath.replace(/[\\/]+$/, "");
      return `${root}\\${text.slice(2)}`;
    }
  }
  return text;
}
