import { describe, expect, it } from "vitest";

import { chordFromEvent, matchChord, type ChordEvent } from "./keymap";

type Mods = Partial<Record<"ctrlKey" | "shiftKey" | "altKey" | "metaKey", boolean>>;

function ev(key: string, mods: Mods = {}, code?: string): ChordEvent {
  return {
    key,
    code: code ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key),
    ctrlKey: mods.ctrlKey === true,
    shiftKey: mods.shiftKey === true,
    altKey: mods.altKey === true,
    metaKey: mods.metaKey === true,
  };
}

describe("matchChord", () => {
  it("matches a full modifier chord", () => {
    expect(matchChord(ev("P", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+P")).toBe(true);
  });

  it("requires every modifier of the chord", () => {
    expect(matchChord(ev("P", { ctrlKey: true }), "Ctrl+Shift+P")).toBe(false);
  });

  it("rejects extra modifiers", () => {
    expect(matchChord(ev("p", { ctrlKey: true, shiftKey: true }), "Ctrl+P")).toBe(false);
  });

  it("matches plain named keys", () => {
    expect(matchChord(ev("ArrowUp"), "ArrowUp")).toBe(true);
  });

  it("rejects a plain key when a modifier chord expects it", () => {
    expect(matchChord(ev("ArrowUp"), "Alt+ArrowUp")).toBe(false);
  });

  it("matches letters case-insensitively", () => {
    expect(matchChord(ev("w", { ctrlKey: true }), "Ctrl+W")).toBe(true);
  });

  it("matches via e.code for latin letters", () => {
    expect(matchChord(ev("w", { ctrlKey: true }, "KeyW"), "Ctrl+W")).toBe(true);
  });

  it("matches through a non-latin layout via e.code", () => {
    // On a Russian layout Ctrl+W arrives as e.key = "С†".
    expect(matchChord(ev("С†", { ctrlKey: true }, "KeyW"), "Ctrl+W")).toBe(true);
  });

  it("matches digits via e.code", () => {
    expect(matchChord(ev("1", {}, "Digit1"), "1")).toBe(true);
  });

  it("rejects chords that name only modifiers", () => {
    expect(matchChord(ev("Escape", { ctrlKey: true }), "Ctrl")).toBe(false);
  });

  it("rejects duplicate modifiers", () => {
    expect(matchChord(ev("x", { ctrlKey: true }), "Ctrl+Ctrl+X")).toBe(false);
  });

  it("rejects an empty chord", () => {
    expect(matchChord(ev("x"), "  ")).toBe(false);
  });

  it("matches the space bar via the Space chord", () => {
    expect(matchChord(ev(" ", {}, "Space"), "Space")).toBe(true);
  });

  it("does not match Space when the chord expects another key", () => {
    expect(matchChord(ev(" ", {}, "Space"), "F2")).toBe(false);
  });
});

describe("chordFromEvent", () => {
  it("serialises the space bar as Space", () => {
    const event = ev(" ", {}, "Space");

    expect(chordFromEvent(event as unknown as KeyboardEvent)).toBe("Space");
  });

  it("round-trips the space chord through matchChord", () => {
    const event: ChordEvent = {
      key: " ",
      code: "Space",
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    };
    const chord = chordFromEvent(event as unknown as KeyboardEvent);

    expect(chord).not.toBeNull();
    expect(matchChord(event, chord as string)).toBe(true);
  });
});


