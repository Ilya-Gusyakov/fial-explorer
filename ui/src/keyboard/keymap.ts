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

  const code = event.code.toLowerCase();
  if (code.startsWith("key") && code.length === 4) {
    pressed.push(code.slice(3));
  } else if (code.startsWith("digit") && code.length === 6) {
    pressed.push(code.slice(5));
  }
  return pressed;
}
