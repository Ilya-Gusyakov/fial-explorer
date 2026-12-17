// Global command registry backing the Ctrl+K palette and the command keymap.
//
// The built-in commands are registered at import time; they act on the store
// through `useStore.getState()` so they work outside of React. Fuzzy search
// matches the query as a case-insensitive subsequence of the command title or
// its id (so "them" finds "Переключить тему" via the `theme.toggle` id).

import { invoke } from "@tauri-apps/api/core";

import {
  persistConfig,
  snapshotConfig,
} from "../config/config";
import { tabPath, useStore } from "../state/store";
import { applyTheme, type Theme } from "../theme/apply";
import themesJson from "../theme/themes.json";

export interface Command {
  id: string;
  title: string;
  run: () => void;
}

const commands = new Map<string, Command>();

export function register(command: Command): void {
  commands.set(command.id, command);
}

export function unregister(id: string): void {
  commands.delete(id);
}

/** Runs a registered command; returns false when the id is unknown. */
export function run(id: string): boolean {
  const command = commands.get(id);
  if (command === undefined) {
    return false;
  }
  command.run();
  return true;
}

export function search(query: string): Command[] {
  const needle = query.toLowerCase();
  const all = [...commands.values()];
  if (needle.length === 0) {
    return all;
  }
  return all.filter(
    (command) =>
      isSubsequence(command.title.toLowerCase(), needle) ||
      isSubsequence(command.id.toLowerCase(), needle),
  );
}

function isSubsequence(haystack: string, needle: string): boolean {
  let cursor = 0;
  for (const char of haystack) {
    if (char === needle[cursor]) {
      cursor += 1;
      if (cursor === needle.length) {
        return true;
      }
    }
  }
  return cursor === needle.length;
}

const THEMES = themesJson as Theme[];

let currentTheme: Theme | null = null;

/** Applies a theme by name; false when the name is unknown. */
export function applyThemeByName(name: string): boolean {
  const theme = THEMES.find((candidate) => candidate.name === name);
  if (theme === undefined) {
    return false;
  }
  applyTheme(theme);
  currentTheme = theme;
  return true;
}

export function currentThemeName(): string {
  return currentTheme?.name ?? "midnight";
}

/** Cycles through all themes in the order of themes.json. */
function toggleTheme(): void {
  const current = currentThemeName();
  const index = THEMES.findIndex((candidate) => candidate.name === current);
  const next = THEMES[(index + 1) % THEMES.length]?.name ?? "midnight";
  applyThemeByName(next);
  persistConfig(() => snapshotConfig(next));
}

register({
  id: "theme.toggle",
  title: "Переключить тему",
  run: toggleTheme,
});

/** Human names for the theme picker commands. */
const THEME_TITLES: Record<string, string> = {
  midnight: "Тема: Ночь",
  paper: "Тема: Бумага",
  glass: "Тема: Стекло (ночь)",
  "glass-light": "Тема: Стекло (день)",
};

for (const theme of THEMES) {
  register({
    id: `theme.set.${theme.name}`,
    title: THEME_TITLES[theme.name] ?? `Тема: ${theme.name}`,
    run: () => {
      if (applyThemeByName(theme.name)) {
        persistConfig(() => snapshotConfig(theme.name));
      }
    },
  });
}

register({
  id: "tab.close",
  title: "Закрыть вкладку",
  run: () => {
    const { activeId, closeTab } = useStore.getState();
    if (activeId !== null) {
      closeTab(activeId);
    }
  },
});

register({
  id: "tab.newHome",
  title: "Открыть домашнюю папку в новой вкладке",
  run: () => {
    void invoke<string>("fx_home_dir").then((home) => {
      void useStore.getState().openTab(home);
    });
  },
});

register({
  id: "dir.up",
  title: "Вверх по дереву",
  run: () => {
    void useStore.getState().goUp();
  },
});

// Bookmarks live in App state; the panel wiring registers this bridge so the
// palette and the keymap can reach them outside of React.
export interface BookmarksBridge {
  add(path: string): void;
  remove(path: string): void;
}

let bookmarksBridge: BookmarksBridge | null = null;

export function setBookmarksBridge(bridge: BookmarksBridge | null): void {
  bookmarksBridge = bridge;
}

function activeTabPath(): string | null {
  const { tabs, activeId } = useStore.getState();
  const tab = tabs.find((item) => item.id === activeId);
  return tab === undefined ? null : tabPath(tab);
}

// A panel open is another host reachable from the palette outside React.
export interface MetaPanelBridge {
  open(): void;
}

let metaPanelBridge: MetaPanelBridge | null = null;

export function setMetaPanelBridge(bridge: MetaPanelBridge | null): void {
  metaPanelBridge = bridge;
}

register({
  id: "meta.edit",
  title: "Заметки и теги для выбранного",
  run: () => {
    metaPanelBridge?.open();
  },
});

register({
  id: "bookmarks.add",
  title: "Добавить текущую папку в закладки",
  run: () => {
    const path = activeTabPath();
    if (path !== null) {
      bookmarksBridge?.add(path);
    }
  },
});

register({
  id: "bookmarks.remove",
  title: "Убрать текущую папку из закладок",
  run: () => {
    const path = activeTabPath();
    if (path !== null) {
      bookmarksBridge?.remove(path);
    }
  },
});
