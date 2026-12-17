// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { isEditableTarget, matchChord, mouseChordFromEvent } from "./keymap";

describe("isEditableTarget", () => {
  it("detects inputs, textareas, selects and contenteditable", () => {
    const textarea = document.createElement("textarea");
    const input = document.createElement("input");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const plain = document.createElement("div");

    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(editable)).toBe(true);
    expect(isEditableTarget(plain)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe("mouseChordFromEvent", () => {
  it("maps browser-side extra buttons to Mouse4/Mouse5", () => {
    expect(mouseChordFromEvent({ button: 3 })).toBe("Mouse4");
    expect(mouseChordFromEvent({ button: 4 })).toBe("Mouse5");
  });

  it("returns null for primary clicks and unknown buttons", () => {
    expect(mouseChordFromEvent({ button: 0 })).toBe(null);
    expect(mouseChordFromEvent({ button: 1 })).toBe(null);
    expect(mouseChordFromEvent({ button: 2 })).toBe(null);
    expect(mouseChordFromEvent({ button: 5 })).toBe(null);
  });

  it("side-button chords match through matchChord", () => {
    const event = {
      key: "Mouse4",
      code: "Mouse4",
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    };
    expect(matchChord(event, "Mouse4")).toBe(true);
    expect(matchChord(event, "Mouse5")).toBe(false);
  });
});
