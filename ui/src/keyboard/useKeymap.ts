import { useEffect, useRef } from "react";

import { isEditableTarget, matchChord, mouseChordFromEvent } from "./keymap";
import type { ChordEvent } from "./keymap";

/**
 * Binds global chords, e.g. `useKeymap({ "Ctrl+W": closeTab })`.
 * The first matching chord wins and the event is consumed. Keyboard events on
 * editable targets (inputs, textareas) are ignored — the keys belong to the
 * text. Mouse side buttons (XButton1/2) match "Mouse4"/"Mouse5" chords.
 * Bindings may change between renders; the listeners are installed once.
 */
export function useKeymap(bindings: Record<string, () => void>): void {
  const latest = useRef(bindings);
  latest.current = bindings;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        // The keys belong to the text being typed, not to the file list.
        return;
      }
      for (const [chord, run] of Object.entries(latest.current)) {
        if (matchChord(event, chord)) {
          event.preventDefault();
          run();
          return;
        }
      }
    };

    const onMouseDown = (event: MouseEvent) => {
      const chord = mouseChordFromEvent(event);
      if (chord === null || isEditableTarget(event.target)) {
        return;
      }
      const synthetic: ChordEvent = {
        key: chord,
        code: chord,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      };
      for (const [candidate, run] of Object.entries(latest.current)) {
        if (matchChord(synthetic, candidate)) {
          event.preventDefault();
          run();
          return;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, []);
}
