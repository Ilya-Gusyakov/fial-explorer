// Global explorer state: tabs, the active listing and the current selection.
//
// The store is the only owner of `entries`; components receive data through
// selectors so virtualized re-renders stay cheap.

import { create } from "zustand";

import { listDir, type Entry } from "../fs/api";

export interface Tab {
  id: string;
  path: string;
}

interface ExplorerState {
  tabs: Tab[];
  activeId: string | null;
  entries: Entry[];
  selection: string | null;
  loading: boolean;
  error: string | null;

  /** Opens the path in a tab (reusing one that already shows it) and lists it. */
  openTab(path: string): Promise<void>;
  closeTab(id: string): void;
  activateTab(id: string): void;
  loadDir(path: string): Promise<void>;
  /** Directories and symlinks navigate; plain files are ignored for now. */
  activateEntry(entry: Entry): Promise<void>;
  goUp(): Promise<void>;
  select(path: string): void;
  selectNext(): void;
  selectPrev(): void;
}

let nextTabId = 0;

/** Parent directory of a Windows-style or generic path, null at drive roots. */
export function parentOf(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (cut <= 0) {
    return null;
  }
  return trimmed.slice(0, cut);
}

export const useStore = create<ExplorerState>()((set, get) => ({
  tabs: [],
  activeId: null,
  entries: [],
  selection: null,
  loading: false,
  error: null,

  openTab: async (path) => {
    const existing = get().tabs.find((tab) => tab.path === path);
    if (existing !== undefined) {
      set({ activeId: existing.id });
    } else {
      const id = `tab-${++nextTabId}`;
      set({ tabs: [...get().tabs, { id, path }], activeId: id });
    }
    await get().loadDir(path);
  },

  closeTab: (id) => {
    const { tabs, activeId } = get();
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index === -1) {
      return;
    }

    const remaining = tabs.filter((tab) => tab.id !== id);
    let nextActive = activeId;
    if (activeId === id) {
      // The tab taking the closed one's place; falls back to the previous.
      nextActive = remaining[index]?.id ?? remaining[index - 1]?.id ?? null;
    }
    set({ tabs: remaining, activeId: nextActive });

    const active = remaining.find((tab) => tab.id === nextActive);
    if (active !== undefined) {
      void get().loadDir(active.path);
    } else {
      // A tabless workspace must not keep showing the closed folder's rows.
      set({ entries: [], selection: null });
    }
  },

  activateTab: (id) => {
    set({ activeId: id });
    const tab = get().tabs.find((item) => item.id === id);
    if (tab !== undefined) {
      void get().loadDir(tab.path);
    }
  },

  loadDir: async (path) => {
    set({ loading: true, error: null });
    try {
      const entries = await listDir(path);
      // `loadDir` may be reached without going through `openTab` (goUp,
      // activateEntry): keep the active tab's path in sync.
      const activeId = get().activeId;
      const tabs = get().tabs.map((tab) =>
        tab.id === activeId ? { ...tab, path } : tab,
      );
      set({ entries, loading: false, tabs, selection: null });
    } catch (error) {
      set({ loading: false, error: String(error), entries: [], selection: null });
    }
  },

  activateEntry: async (entry) => {
    if (entry.kind === "file") {
      return;
    }
    // A symlink may lead anywhere; `list_dir` rejects the file targets and the
    // error lands in state for the UI to show.
    await get().loadDir(entry.path);
  },

  goUp: async () => {
    const active = get().tabs.find((tab) => tab.id === get().activeId);
    if (active === undefined) {
      return;
    }
    const parent = parentOf(active.path);
    if (parent !== null) {
      await get().loadDir(parent);
    }
  },

  select: (path) => {
    set({ selection: path });
  },

  selectNext: () => {
    set({ selection: shifted(get().entries, get().selection, +1) });
  },

  selectPrev: () => {
    set({ selection: shifted(get().entries, get().selection, -1) });
  },
}));

function shifted(
  entries: Entry[],
  selection: string | null,
  delta: number,
): string | null {
  if (entries.length === 0) {
    return null;
  }
  const index =
    selection === null
      ? delta > 0
        ? -1
        : entries.length
      : entries.findIndex((entry) => entry.path === selection);
  const next = Math.min(entries.length - 1, Math.max(0, index + delta));
  return entries[next]?.path ?? null;
}
