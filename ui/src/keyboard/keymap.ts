// Keyboard chord matching.
//
// Matching must work through non-latin keyboard layouts, so a chord key is
// compared against both `event.key` and `event.code` (KeyW → "w", Digit1 → "1").
export interface ChordEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

const MODIFIER_MAP = {
  ctrl: "ctrlKey",
  shift: "shiftKey",
  alt: "altKey",
  meta: "metaKey",
} as const;

type Modifier = keyof typeof MODIFIER_MAP;

const ALL_MODIFIERS = Object.keys(MODIFIER_MAP) as Modifier[];

/** Does `event` match a chord like `"Ctrl+Shift+P"` or `"ArrowUp"`? */
export function matchChord(event: ChordEvent, chord: string): boolean {
  const parts = chord
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return false;
  }

  const modifiers: Modifier[] = [];
  const keys: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower in MODIFIER_MAP) {
      modifiers.push(lower as Modifier);
    } else {
      keys.push(part);
    }
  }

  if (keys.length !== 1) {
    return false;
  }
  if (new Set(modifiers).size !== modifiers.length) {
    return false;
  }

  for (const modifier of ALL_MODIFIERS) {
    if (event[MODIFIER_MAP[modifier]] !== modifiers.includes(modifier)) {
      return false;
    }
  }

  return pressedKeys(event).includes(keys[0]!.toLowerCase());
}

/** Names a pressed key could be referred to by: `e.key` plus decoded `e.code`. */
function pressedKeys(event: ChordEvent): string[] {
  const pressed: string[] = [];
  if (event.key.length > 0) {
    pressed.push(event.key.toLowerCase());
  }

  // The space bar: e.key is " " and e.code is "Space"; the chord key is "Space".
  if (event.key === " " || event.code === "Space") {
    pressed.push("space");
  }

  const code = event.code.toLowerCase();
  if (code.startsWith("key") && code.length === 4) {
    pressed.push(code.slice(3));
  } else if (code.startsWith("digit") && code.length === 6) {
    pressed.push(code.slice(5));
  }
  return pressed;
}

/** Is the keyboard focus inside a text-editing element?
 *
 * Global chords (Backspace, Enter, arrows, Delete) must not fire while the
 * user types in a note textarea or a tag input: the keys belong to the text.
 * Modifier chords are skipped too — Ctrl+C inside an input must copy text,
 * not file paths. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.hasAttribute("contenteditable")) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Serializes a mouse button press into the chord notation.
 *
 * Only the browser-side extra buttons are bindable: button 3 is "Back"
 * (XButton1), button 4 is "Forward" (XButton2). Everything else is a primary
 * click or an unnumbered side button — `null`. */
export function mouseChordFromEvent(event: { button: number }): string | null {
  if (event.button === 3) {
    return "Mouse4";
  }
  if (event.button === 4) {
    return "Mouse5";
  }
  return null;
}

const CHORD_MODIFIERS = [
  ["Ctrl", "ctrlKey"],
  ["Shift", "shiftKey"],
  ["Alt", "altKey"],
  ["Meta", "metaKey"],
] as const;

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta"]);

/**
 * Serialises a keydown into the matchChord notation, e.g. `"Ctrl+Shift+P"`.
 * Letters come from `e.code` (layout-independent) in upper case, special keys
 * keep their `e.key` name, the space bar becomes "Space". Returns null for
 * presses that cannot become a chord: modifier-only keys, dead keys and
 * empty key events.
 */
export function chordFromEvent(event: KeyboardEvent): string | null {
  const name = chordKeyName(event);
  if (name === null) {
    return null;
  }
  const parts: string[] = [];
  for (const [label, flag] of CHORD_MODIFIERS) {
    if (event[flag]) {
      parts.push(label);
    }
  }
  parts.push(name);
  return parts.join("+");
}

function chordKeyName(event: KeyboardEvent): string | null {
  if (/^Key[A-Z]$/.test(event.code)) {
    return event.code.slice(3);
  }
  if (/^Digit[0-9]$/.test(event.code)) {
    return event.code.slice(5);
  }
  if (MODIFIER_KEYS.has(event.key)) {
    return null;
  }
  // The space bar: e.key is " " (or empty on some layouts) with e.code "Space".
  if (event.key === " " || event.code === "Space") {
    return "Space";
  }
  if (event.key.length === 0) {
    return null;
  }
  if (/^[a-zA-Z]$/.test(event.key)) {
    return event.key.toUpperCase();
  }
  return event.key;
}
