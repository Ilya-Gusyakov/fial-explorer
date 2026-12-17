// Minimal INI for user-editable hotkeys: `<id>=<chord>` lines.
//
// The file lives next to config.json (`hotkeys.ini`) and is the source of
// truth for keymap deviations; the settings dialog regenerates it, and a
// hand edit is picked up on the next launch. Sections and comments are
// accepted but not preserved on write — the file is regenerated sorted.

/** Parses INI text into a flat key-value record. Sections and comments are
 * skipped; lines without `=` are skipped; the last duplicate wins. */
export function parseIni(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith(";") || line.startsWith("#") || line.startsWith("[")) {
      continue;
    }
    const cut = line.indexOf("=");
    if (cut <= 0) {
      continue;
    }
    const key = line.slice(0, cut).trim();
    const value = line.slice(cut + 1).trim();
    if (key.length === 0) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

/** Serializes overrides as a stable, sorted `[hotkeys]` file. */
export function serializeIni(overrides: Record<string, string>): string {
  const lines = ["[hotkeys]"];
  for (const key of Object.keys(overrides).sort()) {
    lines.push(`${key}=${overrides[key]}`);
  }
  return lines.join("\n") + "\n";
}

/** Startup decision for the keymap source of truth.
 *
 * A present (even deliberately emptied) `hotkeys.ini` wins over the legacy
 * `config.json` keymap; a missing ini seeds itself once from the config, so
 * pre-ini installs keep their custom chords. */
export function startupOverrides(
  configKeymap: Record<string, string>,
  iniText: string,
): { overrides: Record<string, string>; seedNeeded: boolean } {
  if (iniText.trim() !== "") {
    return { overrides: parseIni(iniText), seedNeeded: false };
  }
  if (Object.keys(configKeymap).length > 0) {
    return { overrides: { ...configKeymap }, seedNeeded: true };
  }
  return { overrides: {}, seedNeeded: false };
}
