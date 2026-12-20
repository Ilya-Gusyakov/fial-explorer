import { describe, expect, it } from "vitest";

import {
  ACTION_DEFAULTS,
  ACTION_LABELS,
  dropActions,
  findConflicts,
  pruneDefaults,
  resolveChords,
} from "./actions";

const ALL_ACTIONS = [
  "nav.down",
  "nav.up",
  "nav.downExtend",
  "nav.upExtend",
  "nav.downFocus",
  "nav.upFocus",
  "nav.enter",
  "nav.upDir",
  "nav.back",
  "nav.forward",
  "nav.gotoPath",
  "tab.close",
  "tab.next",
  "tab.prev",
  "palette.open",
  "search.open",
  "bookmarks.add",
  "split.toggle",
  "clip.copy",
  "clip.cut",
  "clip.paste",
  "view.toggleHidden",
  "file.rename",
  "file.delete",
  "file.deletePermanent",
  "select.all",
];

describe("ACTION_DEFAULTS", () => {
  it("covers every built-in action with a chord", () => {
    expect(Object.keys(ACTION_DEFAULTS).sort()).toEqual([...ALL_ACTIONS].sort());
    for (const chord of Object.values(ACTION_DEFAULTS)) {
      expect(chord.length).toBeGreaterThan(0);
    }
  });

  it("keeps the historic chords", () => {
    expect(ACTION_DEFAULTS).toEqual({
      "nav.down": "ArrowDown",
      "nav.up": "ArrowUp",
      "nav.downExtend": "Shift+ArrowDown",
      "nav.upExtend": "Shift+ArrowUp",
      "nav.downFocus": "Ctrl+ArrowDown",
      "nav.upFocus": "Ctrl+ArrowUp",
      "nav.enter": "Enter",
      "nav.upDir": "Backspace",
      "nav.back": "Alt+ArrowLeft",
      "nav.forward": "Alt+ArrowRight",
      "nav.gotoPath": "Ctrl+L",
      "tab.close": "Ctrl+W",
      "tab.next": "Ctrl+Tab",
      "tab.prev": "Ctrl+Shift+Tab",
      "palette.open": "Ctrl+K",
      "search.open": "Ctrl+P",
      "bookmarks.add": "Ctrl+D",
      "split.toggle": "Ctrl+\\",
      "clip.copy": "Ctrl+C",
      "clip.cut": "Ctrl+X",
      "clip.paste": "Ctrl+V",
      "view.toggleHidden": "Ctrl+H",
      "file.rename": "F2",
      "file.delete": "Delete",
      "file.deletePermanent": "Shift+Delete",
      "select.all": "Ctrl+A",
    });
  });

  it("labels every action in russian", () => {
    expect(Object.keys(ACTION_LABELS).sort()).toEqual([...ALL_ACTIONS].sort());
    for (const label of Object.values(ACTION_LABELS)) {
      expect(label.length).toBeGreaterThan(0);
    }
  });
});

describe("resolveChords", () => {
  it("returns the defaults without overrides", () => {
    expect(resolveChords(ACTION_DEFAULTS, {})).toEqual(ACTION_DEFAULTS);
  });

  it("applies overrides by action id", () => {
    const resolved = resolveChords(ACTION_DEFAULTS, { "nav.down": "Ctrl+J" });

    expect(resolved["nav.down"]).toBe("Ctrl+J");
    expect(resolved["nav.up"]).toBe("ArrowUp");
  });

  it("ignores ids outside the defaults", () => {
    expect(
      resolveChords(ACTION_DEFAULTS, { "theme.toggle": "Ctrl+T", junk: "x" }),
    ).toEqual(ACTION_DEFAULTS);
  });

  it("does not mutate the defaults", () => {
    resolveChords(ACTION_DEFAULTS, { "nav.down": "Ctrl+J" });

    expect(ACTION_DEFAULTS["nav.down"]).toBe("ArrowDown");
  });
});

describe("pruneDefaults", () => {
  it("drops overrides equal to the default chord", () => {
    expect(
      pruneDefaults(ACTION_DEFAULTS, { "nav.down": "ArrowDown", "nav.up": "Ctrl+J" }),
    ).toEqual({ "nav.up": "Ctrl+J" });
  });

  it("keeps ids outside the defaults", () => {
    expect(
      pruneDefaults(ACTION_DEFAULTS, { "theme.toggle": "Ctrl+T" }),
    ).toEqual({ "theme.toggle": "Ctrl+T" });
  });
});

describe("findConflicts", () => {
  it("flags actions sharing a chord", () => {
    const resolved = {
      "nav.down": "Ctrl+J",
      "nav.up": "Ctrl+J",
      "nav.enter": "Enter",
    };

    expect(findConflicts(resolved)).toEqual({ "Ctrl+J": ["nav.down", "nav.up"] });
  });

  it("returns an empty map when every chord is unique", () => {
    expect(
      findConflicts({ "nav.down": "ArrowDown", "nav.up": "ArrowUp" }),
    ).toEqual({});
  });

  it("treats different modifier counts as different chords", () => {
    expect(findConflicts({ a: "Ctrl+K", b: "Ctrl+Shift+K" })).toEqual({});
  });
});

describe("dropActions", () => {
  it("removes action overrides and keeps command chords", () => {
    expect(
      dropActions(
        { "nav.down": "Ctrl+J", "theme.toggle": "Ctrl+T" },
        ACTION_DEFAULTS,
      ),
    ).toEqual({ "theme.toggle": "Ctrl+T" });
  });
});
