// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { chordFromEvent } from "./keymap";

function press(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

describe("chordFromEvent", () => {
  it("serialises modifiers in the Ctrl, Shift, Alt order", () => {
    expect(
      chordFromEvent(
        press({ key: "x", code: "KeyX", ctrlKey: true, shiftKey: true, altKey: true }),
      ),
    ).toBe("Ctrl+Shift+Alt+X");
  });

  it("uppercases letters and prefers e.code over the layout", () => {
    expect(chordFromEvent(press({ key: "p", code: "KeyP", ctrlKey: true }))).toBe("Ctrl+P");
    // On a Russian layout Ctrl+W arrives as e.key = "ц".
    expect(chordFromEvent(press({ key: "ц", code: "KeyW", ctrlKey: true }))).toBe("Ctrl+W");
  });

  it("serialises digits via e.code", () => {
    expect(chordFromEvent(press({ key: "1", code: "Digit1" }))).toBe("1");
    expect(chordFromEvent(press({ key: "!", code: "Digit1", shiftKey: true }))).toBe("Shift+1");
  });

  it("keeps special keys as is", () => {
    expect(chordFromEvent(press({ key: "ArrowDown", code: "ArrowDown" }))).toBe("ArrowDown");
    expect(chordFromEvent(press({ key: "ArrowUp", code: "ArrowUp" }))).toBe("ArrowUp");
    expect(chordFromEvent(press({ key: "F2", code: "F2" }))).toBe("F2");
    expect(chordFromEvent(press({ key: "Escape", code: "Escape" }))).toBe("Escape");
    expect(chordFromEvent(press({ key: "Tab", code: "Tab" }))).toBe("Tab");
    expect(chordFromEvent(press({ key: "Enter", code: "Enter" }))).toBe("Enter");
    expect(chordFromEvent(press({ key: "Backspace", code: "Backspace" }))).toBe("Backspace");
    expect(chordFromEvent(press({ key: "Delete", code: "Delete" }))).toBe("Delete");
    expect(chordFromEvent(press({ key: "Delete", code: "Delete", shiftKey: true }))).toBe(
      "Shift+Delete",
    );
  });

  it("round-trips through matchChord", async () => {
    const { matchChord } = await import("./keymap");
    const event = press({ key: "p", code: "KeyP", ctrlKey: true, shiftKey: true });
    const chord = chordFromEvent(event);

    expect(chord).not.toBeNull();
    expect(matchChord(event, chord as string)).toBe(true);
  });

  it("returns null for modifier-only presses", () => {
    expect(chordFromEvent(press({ key: "Shift", code: "ShiftLeft", shiftKey: true }))).toBeNull();
    expect(chordFromEvent(press({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(chordFromEvent(press({ key: "Alt", code: "AltLeft", altKey: true }))).toBeNull();
    expect(chordFromEvent(press({ key: "Meta", code: "MetaLeft", metaKey: true }))).toBeNull();
  });

  it("returns null when no key name is available", () => {
    expect(chordFromEvent(press({ key: "", code: "" }))).toBeNull();
  });
});
