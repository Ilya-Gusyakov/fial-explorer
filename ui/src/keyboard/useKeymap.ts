import { useEffect, useRef } from "react";

import { matchChord } from "./keymap";

/**
 * Binds global keyboard chords, e.g. `useKeymap({ "Ctrl+W": closeTab })`.
 * The first matching chord wins and the event is consumed. Bindings may change
 * between renders; the listener itself is installed once.
 */
export function useKeymap(bindings: Record<string, () => void>): void {
  const latest = useRef(bindings);
  latest.current = bindings;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      for (const [chord, run] of Object.entries(latest.current)) {
        if (matchChord(event, chord)) {
          event.preventDefault();
          run();
          return;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
