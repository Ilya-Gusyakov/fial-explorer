import { useEffect, useMemo, useState } from "react";

import { chordFromEvent } from "../keyboard/keymap";
import { useKeymap } from "../keyboard/useKeymap";
import {
  ACTION_DEFAULTS,
  ACTION_LABELS,
  dropActions,
  pruneDefaults,
  resolveChords,
} from "../settings/actions";

interface SettingsDialogProps {
  /** Current config overrides keyed by action id. */
  keymap: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  onClose: () => void;
}

/**
 * Modal editor for the built-in action chords: pick an action, press the new
 * key combination, Escape cancels the capture. Overrides deviating from
 * ACTION_DEFAULTS travel to the config through onChange.
 */
export function SettingsDialog({ keymap, onChange, onClose }: SettingsDialogProps) {
  const [capturing, setCapturing] = useState<string | null>(null);

  const resolved = useMemo(
    () => resolveChords(ACTION_DEFAULTS, keymap),
    [keymap],
  );

  // While capturing, the next keydown becomes the new chord; Escape cancels.
  useEffect(() => {
    if (capturing === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      const chord = chordFromEvent(event);
      if (chord === null) {
        return;
      }
      if (chord === "Escape") {
        setCapturing(null);
        return;
      }
      onChange(
        pruneDefaults(ACTION_DEFAULTS, { ...keymap, [capturing]: chord }),
      );
      setCapturing(null);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [capturing, keymap, onChange]);

  // While capturing every key belongs to the capture, not to the dialog.
  useKeymap(capturing === null ? { Escape: onClose } : {});

  function resetAction(id: string): void {
    const { [id]: _dropped, ...rest } = keymap;
    onChange(rest);
  }

  return (
    <div
      className="settings__overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="settings" role="dialog" aria-label="Горячие клавиши">
        <div className="settings__title">Горячие клавиши</div>
        <ul className="settings__list">
          {Object.keys(ACTION_DEFAULTS).map((id) => {
            const isCapturing = capturing === id;
            return (
              <li key={id} className="settings__row" title={id}>
                <span className="settings__name">{ACTION_LABELS[id]}</span>
                <span
                  className={
                    isCapturing
                      ? "settings__chord settings__chord--capturing"
                      : "settings__chord"
                  }
                >
                  {isCapturing ? "Нажмите клавиши…" : resolved[id]}
                </span>
                <button
                  type="button"
                  className="dialog__button"
                  onClick={() => setCapturing(isCapturing ? null : id)}
                >
                  {isCapturing ? "Отмена" : "Изменить"}
                </button>
                <button
                  type="button"
                  className="dialog__button"
                  onClick={() => resetAction(id)}
                >
                  Сбросить
                </button>
              </li>
            );
          })}
        </ul>
        <div className="settings__footer">
          <button
            type="button"
            className="dialog__button"
            onClick={() => onChange(dropActions(keymap, ACTION_DEFAULTS))}
          >
            Сбросить все
          </button>
          <button type="button" className="dialog__button" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
