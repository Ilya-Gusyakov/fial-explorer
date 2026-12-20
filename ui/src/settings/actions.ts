// Built-in UI actions and their default keyboard chords.
//
// An actionId is a stable string ("nav.down") and doubles as the config.keymap
// key; chords use the matchChord notation ("Ctrl+Shift+P"). The settings dialog
// edits overrides by actionId, resolveChords applies them over the defaults and
// pruneDefaults keeps only deviations so the config stays minimal.

export const ACTION_DEFAULTS: Record<string, string> = {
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
};

/** Human-readable names for the settings dialog, keyed like ACTION_DEFAULTS. */
export const ACTION_LABELS: Record<string, string> = {
  "nav.down": "Вниз по списку",
  "nav.up": "Вверх по списку",
  "nav.downExtend": "Вниз с расширением выделения",
  "nav.upExtend": "Вверх с расширением выделения",
  "nav.downFocus": "Вниз без смены выделения",
  "nav.upFocus": "Вверх без смены выделения",
  "nav.enter": "Открыть выбранное",
  "nav.upDir": "В родительскую папку",
  "nav.back": "Назад по истории",
  "nav.forward": "Вперёд по истории",
  "nav.gotoPath": "Перейти к папке по пути",
  "tab.close": "Закрыть вкладку",
  "tab.next": "Следующая вкладка",
  "tab.prev": "Предыдущая вкладка",
  "palette.open": "Палитра команд",
  "search.open": "Поиск по файлам",
  "bookmarks.add": "Добавить папку в закладки",
  "split.toggle": "Разделить панель надвое",
  "clip.copy": "Копировать",
  "clip.cut": "Вырезать",
  "clip.paste": "Вставить",
  "view.toggleHidden": "Показать/скрыть скрытые",
  "file.rename": "Переименовать",
  "file.delete": "Удалить в корзину",
  "file.deletePermanent": "Удалить навсегда",
  "select.all": "Выделить всё",
};

/** Applies user overrides on top of the defaults; unknown ids are ignored. */
export function resolveChords(
  defaults: Record<string, string>,
  overrides: Record<string, string>,
): Record<string, string> {
  const resolved = { ...defaults };
  for (const [id, chord] of Object.entries(overrides)) {
    if (id in resolved) {
      resolved[id] = chord;
    }
  }
  return resolved;
}

/** Drops overrides equal to the default chord: the config stores deviations only. */
export function pruneDefaults(
  defaults: Record<string, string>,
  overrides: Record<string, string>,
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [id, chord] of Object.entries(overrides)) {
    if (defaults[id] !== chord) {
      kept[id] = chord;
    }
  }
  return kept;
}

/**
 * Groups action ids by chord and keeps only chords shared by several actions:
 * chord → ids, one entry per chord with more than one action.
 */
export function findConflicts(
  resolved: Record<string, string>,
): Record<string, string[]> {
  const byChord: Record<string, string[]> = {};
  for (const [id, chord] of Object.entries(resolved)) {
    (byChord[chord] ??= []).push(id);
  }
  const conflicts: Record<string, string[]> = {};
  for (const [chord, ids] of Object.entries(byChord)) {
    if (ids.length > 1) {
      conflicts[chord] = ids;
    }
  }
  return conflicts;
}

/** Removes action overrides, keeping command chords like `theme.toggle`. */
export function dropActions(
  keymap: Record<string, string>,
  defaults: Record<string, string>,
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [id, chord] of Object.entries(keymap)) {
    if (!(id in defaults)) {
      kept[id] = chord;
    }
  }
  return kept;
}
