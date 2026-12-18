import { useEffect, useMemo, useState } from "react";

import {
  explorerIntegrate,
  explorerRemove,
  explorerStatus,
  hotkeysPath,
  type ExplorerIntegrationStatus,
} from "../fs/api";
import { chordFromEvent, mouseChordFromEvent } from "../keyboard/keymap";
import { useKeymap } from "../keyboard/useKeymap";
import {
  ACTION_DEFAULTS,
  ACTION_LABELS,
  dropActions,
  findConflicts,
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
  const [iniPath, setIniPath] = useState<string | null>(null);
  const [explorer, setExplorer] = useState<ExplorerIntegrationStatus | null>(null);

  useEffect(() => {
    void hotkeysPath()
      .then(setIniPath)
      .catch(() => {});
    void explorerStatus()
      .then(setExplorer)
      .catch(() => {});
  }, []);

  async function toggleExplorer(): Promise<void> {
    if (explorer === null) {
      return;
    }
    try {
      if (explorer.installed) {
        await explorerRemove();
      } else {
        await explorerIntegrate();
      }
      setExplorer(await explorerStatus());
    } catch (err) {
      console.error("explorer integration failed", err);
    }
  }

  const resolved = useMemo(
    () => resolveChords(ACTION_DEFAULTS, keymap),
    [keymap],
  );

  // Conflicts are computed over the resolved chords, not the raw overrides.
  const conflictsByChord = useMemo(() => findConflicts(resolved), [resolved]);
  const hasConflicts = Object.keys(conflictsByChord).length > 0;
  const conflictChordById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [chord, ids] of Object.entries(conflictsByChord)) {
      for (const id of ids) {
        map[id] = chord;
      }
    }
    return map;
  }, [conflictsByChord]);

  // While capturing, the next keydown (or a side mouse button) becomes the new
  // chord; Escape cancels.
  useEffect(() => {
    if (capturing === null) {
      return;
    }
    const finish = (chord: string): void => {
      onChange(
        pruneDefaults(ACTION_DEFAULTS, { ...keymap, [capturing]: chord }),
      );
      setCapturing(null);
    };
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
      finish(chord);
    };
    // Side mouse buttons are bindable chords; the capture must swallow them
    // before the webview turns XButton1 into "history back".
    const onMouseDown = (event: MouseEvent): void => {
      const chord = mouseChordFromEvent(event);
      if (chord !== null) {
        event.preventDefault();
        event.stopPropagation();
        finish(chord);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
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
        {hasConflicts ? (
          <div className="settings__conflict-note" role="alert">
            Одна клавиша назначена нескольким действиям — сработает последнее в
            списке
          </div>
        ) : null}
        <ul className="settings__list">
          {Object.keys(ACTION_DEFAULTS).map((id) => {
            const isCapturing = capturing === id;
            const isConflicting = !isCapturing && id in conflictChordById;
            return (
              <li
                key={id}
                className={isConflicting ? "settings__row conflict" : "settings__row"}
                data-tip={id}
              >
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
        <div className="settings__explorer">
          <div className="settings__title">Меню Проводника</div>
          <div className="settings__explorer-row">
            <span className="settings__explorer-text">
              {explorer === null
                ? "Проверяю…"
                : explorer.installed
                  ? `Пункт «Открыть в Fial Explorer» добавлен в меню папок и дисков${explorer.exe !== null ? ` (${explorer.exe})` : ""}`
                  : "Пункт «Открыть в Fial Explorer» не добавлен"}
            </span>
            <button
              type="button"
              className="dialog__button"
              disabled={explorer === null}
              onClick={() => void toggleExplorer()}
            >
              {explorer?.installed ? "Убрать" : "Включить"}
            </button>
          </div>
        </div>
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
        <div className="settings__filehint" data-tip={iniPath ?? undefined}>
          Правки сохраняются в {iniPath ?? "hotkeys.ini"} — его же можно править
          руками, изменения подхватятся на следующем запуске
        </div>
      </div>
    </div>
  );
}
