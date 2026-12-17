import { describe, expect, it } from "vitest";

import { parseIni, serializeIni, startupOverrides } from "./ini";

describe("parseIni", () => {
  it("reads key=value lines, ignoring sections, comments and garbage", () => {
    const text = [
      "; комментарий",
      "# тоже комментарий",
      "[hotkeys]",
      "nav.down=Ctrl+Shift+Down",
      "",
      "просто строка без знака равенства",
      "  clip.copy = Ctrl+C  ",
    ].join("\n");

    expect(parseIni(text)).toEqual({
      "nav.down": "Ctrl+Shift+Down",
      "clip.copy": "Ctrl+C",
    });
  });

  it("duplicate keys: the last one wins", () => {
    expect(parseIni("a=1\na=2")).toEqual({ a: "2" });
  });

  it("empty or blank text parses to an empty record", () => {
    expect(parseIni("")).toEqual({});
    expect(parseIni("\n\n   \n[hotkeys]\n")).toEqual({});
  });
});

describe("serializeIni", () => {
  it("writes a stable [hotkeys] file sorted by key", () => {
    const text = serializeIni({
      "clip.copy": "Ctrl+C",
      "nav.down": "Ctrl+Shift+Down",
    });
    expect(text).toBe("[hotkeys]\nclip.copy=Ctrl+C\nnav.down=Ctrl+Shift+Down\n");
  });

  it("empty overrides produce an empty-ish header-only file", () => {
    expect(serializeIni({})).toBe("[hotkeys]\n");
  });
});

describe("round-trip", () => {
  it("parse(serialize) preserves the overrides", () => {
    const overrides = {
      "nav.down": "Ctrl+Shift+Down",
      "theme.toggle": "Ctrl+Shift+T",
    };
    expect(parseIni(serializeIni(overrides))).toEqual(overrides);
  });
});

describe("startupOverrides", () => {
  it("uses the ini text when it is present", () => {
    const ini = "[hotkeys]\nnav.down=Ctrl+Shift+Down\n";
    expect(startupOverrides({ "clip.copy": "Ctrl+C" }, ini)).toEqual({
      overrides: { "nav.down": "Ctrl+Shift+Down" },
      seedNeeded: false,
    });
  });

  it("seeds from config.keymap when the ini is absent and the keymap is non-empty", () => {
    expect(startupOverrides({ "clip.copy": "Ctrl+C" }, "")).toEqual({
      overrides: { "clip.copy": "Ctrl+C" },
      seedNeeded: true,
    });
    // Whitespace-only ini counts as absent too.
    expect(startupOverrides({ "clip.copy": "Ctrl+C" }, "  \n")).toEqual({
      overrides: { "clip.copy": "Ctrl+C" },
      seedNeeded: true,
    });
  });

  it("starts clean when both are empty", () => {
    expect(startupOverrides({}, "")).toEqual({ overrides: {}, seedNeeded: false });
  });

  it("an empty ini wins over a stale config.keymap once it exists", () => {
    // The user deliberately emptied the file: no re-seeding from config.
    expect(startupOverrides({ "clip.copy": "Ctrl+C" }, "[hotkeys]\n")).toEqual({
      overrides: {},
      seedNeeded: false,
    });
  });
});
