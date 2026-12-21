// Persisted app config: theme, tabs and the keymap overrides.
//
// Writes are debounced: bursts of state changes collapse into one saveConfig
// call 500 ms after the last change. The keymap holds actionId and command id
// overrides (edited in the settings dialog); every save carries it through.

import { loadConfig, saveConfig } from "../fs/api";
import { folderViewKey, type ViewMode } from "../grid/grid";
import { DEFAULT_SORT, isSortKey, type SortState } from "../state/sort";
import { tabPath, useStore } from "../state/store";

/** The acceptedPlugins record the backend keeps in config.json. */
export interface AcceptedPlugin {
  version: string;
  entry: string;
}

export interface AppConfig {
  version: 1;
  theme: string;
  keymap: Record<string, string>;
  tabs: string[];
  activeTabIndex: number;
  bookmarks: string[];
  acceptedPlugins: Record<string, AcceptedPlugin>;
  /** Personalization overrides (see src/personalize/personalize.ts). */
  personalize: Record<string, string>;
  /** Column sort of the file list (name/size/modified + direction). */
  sort: SortState;
  /** Show dot-files and entries with the Windows hidden attribute (Ctrl+H). */
  showHidden: boolean;
  /** File layout remembered per folder (list or grid), keyed by folderViewKey. */
  folderViews: Record<string, ViewMode>;
  /** Navigation sidebar folded to a thin icon rail. */
  sidebarCollapsed: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  version: 1,
  theme: "glass-clear",
  keymap: {},
  tabs: [],
  activeTabIndex: 0,
  bookmarks: [],
  acceptedPlugins: {},
  personalize: {},
  sort: DEFAULT_SORT,
  showHidden: false,
  folderViews: {},
  sidebarCollapsed: false,
};

function defaults(): AppConfig {
  return { ...DEFAULT_CONFIG, keymap: {}, tabs: [], bookmarks: [] };
}

function parseFolderViews(value: unknown): Record<string, ViewMode> {
  if (!isRecordObject(value)) {
    return {};
  }
  const out: Record<string, ViewMode> = {};
  for (const [key, mode] of Object.entries(value)) {
    if (mode === "grid" || mode === "list") {
      out[folderViewKey(key)] = mode;
    }
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function parseAcceptedPlugins(
  value: unknown,
): Record<string, AcceptedPlugin> {
  if (!isRecordObject(value)) {
    return {};
  }
  const accepted: Record<string, AcceptedPlugin> = {};
  for (const [id, entry] of Object.entries(value)) {
    if (!isRecordObject(entry)) {
      continue;
    }
    if (typeof entry.version === "string" && typeof entry.entry === "string") {
      accepted[id] = { version: entry.version, entry: entry.entry };
    }
  }
  return accepted;
}

function parsePersonalize(value: unknown): Record<string, string> {
  if (!isRecordObject(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" || typeof entry === "number") {
      out[key] = String(entry);
    }
  }
  return out;
}

function parseSort(value: unknown): SortState {
  if (!isRecordObject(value)) {
    return { ...DEFAULT_SORT };
  }
  const key = isSortKey(value.key) ? value.key : DEFAULT_SORT.key;
  const descending =
    typeof value.descending === "boolean" ? value.descending : DEFAULT_SORT.descending;
  return { key, descending };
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
    acceptedPlugins: parseAcceptedPlugins(config.acceptedPlugins),
    personalize: parsePersonalize(config.personalize),
    sort: parseSort(config.sort),
    showHidden: config.showHidden === true,
    folderViews: parseFolderViews(config.folderViews),
    sidebarCollapsed: config.sidebarCollapsed === true,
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

/** acceptedPlugins loaded at startup, carried into every save. */
let storedAcceptedPlugins: Record<string, AcceptedPlugin> = {};

export function rememberAcceptedPlugins(
  acceptedPlugins: Record<string, AcceptedPlugin>,
): void {
  storedAcceptedPlugins = { ...acceptedPlugins };
}

/** Personalization overrides loaded at startup, carried into every save. */
let storedPersonalize: Record<string, string> = {};

export function rememberPersonalize(personalize: Record<string, string>): void {
  storedPersonalize = { ...personalize };
}

/** List sort loaded at startup, carried into every save. */
let storedSort: SortState = { ...DEFAULT_SORT };

export function rememberSort(sort: SortState): void {
  storedSort = { ...sort };
}

/** Hidden-files toggle loaded at startup, carried into every save. */
let storedShowHidden = false;

export function rememberShowHidden(showHidden: boolean): void {
  storedShowHidden = showHidden;
}

/** Per-folder layouts loaded at startup, carried into every save. */
let storedFolderViews: Record<string, ViewMode> = {};

export function rememberFolderViews(views: Record<string, ViewMode>): void {
  storedFolderViews = { ...views };
}

/** Sidebar folded state loaded at startup, carried into every save. */
let storedSidebarCollapsed = false;

export function rememberSidebarCollapsed(collapsed: boolean): void {
  storedSidebarCollapsed = collapsed;
}

/** Full config snapshot for the current app state under the given theme. */
export function snapshotConfig(theme: string): AppConfig {
  const { tabs, activeId } = useStore.getState();
  const index = tabs.findIndex((tab) => tab.id === activeId);
  return {
    version: 1,
    theme,
    keymap: { ...storedKeymap },
    tabs: tabs.map(tabPath),
    activeTabIndex: Math.max(0, index),
    bookmarks: [...storedBookmarks],
    acceptedPlugins: { ...storedAcceptedPlugins },
    personalize: { ...storedPersonalize },
    sort: { ...storedSort },
    showHidden: storedShowHidden,
    folderViews: { ...storedFolderViews },
    sidebarCollapsed: storedSidebarCollapsed,
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingState: (() => Partial<AppConfig>) | null = null;

/** Writes the pending state now; a failed save is logged, never thrown. */
function writePending(): Promise<void> {
  const build = pendingState;
  pendingState = null;
  if (build === null) {
    return Promise.resolve();
  }
  return saveConfig(JSON.stringify(build())).catch((error: unknown) => {
    console.error("fx_save_config failed", error);
  });
}

/** Debounced save: calls saveConfig once, 500 ms after the last call. */
export function persistConfig(getState: () => Partial<AppConfig>): void {
  pendingState = getState;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void writePending();
  }, 500);
}

/** Writes a pending debounced save right now and cancels the timer (the
 * window is closing, so a save still waiting in the debounce would be lost). */
export function flushConfig(): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  return writePending();
}
