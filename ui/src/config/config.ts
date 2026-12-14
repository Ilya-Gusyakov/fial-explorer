// Persisted app config: theme, tabs and the command keymap.
//
// Writes are debounced: bursts of state changes collapse into one saveConfig
// call 500 ms after the last change. The keymap is never edited at runtime yet,
// but it travels through every save so a future editor does not silently drop it.

import { loadConfig, saveConfig } from "../fs/api";
import { useStore } from "../state/store";

export interface AppConfig {
  version: 1;
  theme: string;
  keymap: Record<string, string>;
  tabs: string[];
  activeTabIndex: number;
  bookmarks: string[];
}

export const DEFAULT_CONFIG: AppConfig = {
  version: 1,
  theme: "midnight",
  keymap: {},
  tabs: [],
  activeTabIndex: 0,
  bookmarks: [],
};

function defaults(): AppConfig {
  return { ...DEFAULT_CONFIG, keymap: {}, tabs: [], bookmarks: [] };
}

function isRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

/** Parses the raw config JSON; anything unreadable falls back to the defaults. */
export async function loadAppConfig(): Promise<AppConfig> {
  let raw: string;
  try {
    raw = await loadConfig();
  } catch {
    return defaults();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults();
  }

  if (!isRecord(parsed)) {
    return defaults();
  }

  const config = parsed as Partial<AppConfig>;
  return {
    version: 1,
    theme: typeof config.theme === "string" ? config.theme : DEFAULT_CONFIG.theme,
    keymap: isRecord(config.keymap) ? { ...config.keymap } : {},
    tabs: Array.isArray(config.tabs)
      ? config.tabs.filter((path): path is string => typeof path === "string")
      : [],
    activeTabIndex:
      typeof config.activeTabIndex === "number" ? config.activeTabIndex : 0,
    bookmarks: Array.isArray(config.bookmarks)
      ? config.bookmarks.filter((path): path is string => typeof path === "string")
      : [],
  };
}

/** Bookmarks loaded at startup, carried into every save. */
let storedBookmarks: string[] = [];

export function rememberBookmarks(bookmarks: string[]): void {
  storedBookmarks = [...bookmarks];
}

/** Keymap loaded at startup, carried into every save. */
let storedKeymap: Record<string, string> = {};

export function rememberKeymap(keymap: Record<string, string>): void {
  storedKeymap = { ...keymap };
}

/** Full config snapshot for the current app state under the given theme. */
export function snapshotConfig(theme: string): AppConfig {
  const { tabs, activeId } = useStore.getState();
  const index = tabs.findIndex((tab) => tab.id === activeId);
  return {
    version: 1,
    theme,
    keymap: { ...storedKeymap },
    tabs: tabs.map((tab) => tab.path),
    activeTabIndex: Math.max(0, index),
    bookmarks: [...storedBookmarks],
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced save: calls saveConfig once, 500 ms after the last call. */
export function persistConfig(getState: () => Partial<AppConfig>): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveConfig(JSON.stringify(getState()));
  }, 500);
}
