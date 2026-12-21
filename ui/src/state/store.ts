// Global explorer state: tabs with split panes, listings and the selection.
//
// The store is the only owner of `entries` (held per pane); components receive
// data through selectors over the active pane so virtualized re-renders stay
// cheap. Navigation and clipboard actions always operate on the active pane;
// pane focus moves with the mouse only.

import { create } from "zustand";

import {
  cancelOp,
  clipboardFiles,
  clipboardWriteFiles,
  convertFiles,
  dirSizes,
  listDir,
  openEntry,
  type ConvertReply,
  type Entry,
  type SortKey,
  type StartupTarget,
} from "../fs/api";
import { deleteEntries, renameEntry, runOps, type OpsHooks } from "../fs/ops";
import { folderViewKey, type ViewMode } from "../grid/grid";
import { CLEANUP_PATH } from "../cleanup/cleanup";
import { PERSONALIZE_PATH } from "../personalize/personalize";
import { baseNameOf, type OpJob, type OpState } from "./opJob";
import { DEFAULT_SORT, nextSort, sortOptions, type SortState } from "./sort";
import {
  droppablePaths,
  isInsideOrSame,
  parentDir,
  type TransferMode,
} from "../dnd/transfer";

/** One half of a split listing inside a tab. */
export interface Pane {
  path: string;
  entries: Entry[];
  /** Selected entry paths, in listing order for ranges, click order otherwise. */
  selection: string[];
  /** Where a Shift-click range starts (the last plain/Ctrl-clicked row). */
  anchor: string | null;
  /** The focused row the keyboard arrows move from. */
  cursor: string | null;
  /** Quick name filter typed in the list (empty string = off). */
  filter?: string;
  loading: boolean;
  error: string | null;
}

export interface Tab {
  id: string;
  /** One pane normally; `splitToggle` grows this to two and back. */
  panes: Pane[];
  activePaneIndex: 0 | 1;
  /** Folder history of the active pane: Alt+Left walks back, Alt+Right forward. */
  historyBack?: string[];
  historyForward?: string[];
}

export interface Clipboard {
  mode: "copy" | "cut";
  paths: string[];
}

interface ExplorerState {
  tabs: Tab[];
  activeId: string | null;
  clipboard: Clipboard | null;
  /** Copy/move/delete job in flight (then its outcome until the panel fades). */
  opJob: OpJob | null;
  /** File list column sort (name/size/modified, ascending/descending). */
  sort: SortState;
  /** Show dot-files and Windows hidden-attribute entries in listings. */
  showHidden: boolean;
  /** Applies the hidden-files flag without relisting (config load). */
  setShowHidden(showHidden: boolean): void;
  /** Flips the hidden-files flag and relists the active tab's panes. */
  toggleHidden(): void;
  /** File layout (list/grid) remembered per folder, keyed by folderViewKey. */
  folderViews: Record<string, ViewMode>;
  /** Applies saved layouts without persisting (config load). */
  setFolderViews(views: Record<string, ViewMode>): void;
  /** Remembers the layout chosen for one folder. */
  setFolderView(path: string, mode: ViewMode): void;
  /** Asynchronously computed folder sizes (bytes), keyed by folder path. */
  folderSizes: Record<string, number>;
  /** Requests sizes for folders not fetched yet (one backend call per path);
   * `fresh` recomputes even known folders (after file operations). */
  requestDirSizes(paths: string[], fresh?: boolean): void;
  /** Drops cached sizes of `dirs` and their ancestors and recomputes them
   * right away, so a folder's number follows copy/delete/convert at once. */
  invalidateDirSizes(dirs: string[]): void;
  /**
   * Nonce of entry-meta changes (note, color, tags). Any successful meta
   * write increments it; live views of meta (the list's color dots) watch
   * this number instead of polling.
   */
  metaVersion: number;

  /** Opens the path in a tab (reusing one that already shows it) and lists it. */
  openTab(path: string): Promise<void>;
  /** Opens every command-line target as a tab and selects the requested file
   * (first launch arguments and paths from a second instance share this). */
  openTargets(targets: StartupTarget[]): Promise<void>;
  closeTab(id: string): void;
  activateTab(id: string): void;
  /** Grows the active tab to two panes or collapses it back to one. */
  splitToggle(): void;
  /** Focuses a pane; the keyboard never moves pane focus. */
  focusPane(index: 0 | 1): void;
  /** Lists `path` into a pane of the active tab (the active pane by default). */
  loadDir(path: string, paneIndex?: number): Promise<void>;
  /** History: walks back/forward through folders visited in the active tab. */
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  /** Writes the quick name filter of the active pane and clears the selection. */
  setFilter(filter: string): void;
  /** Directories and symlinks navigate; plain files are ignored for now. */
  activateEntry(entry: Entry): Promise<void>;
  goUp(): Promise<void>;
  /** Replaces the selection with a single path (plain click / keyboard). */
  select(path: string): void;
  /** Ctrl-click: adds the path to the selection or removes it from it. */
  toggleSelection(path: string): void;
  /** Shift-click: selects the range from the anchor to `path`. */
  selectRange(path: string): void;
  selectAll(): void;
  clearSelection(): void;
  /** Replaces the selection with the given paths (rubber-band selection). */
  selectPaths(paths: string[]): void;
  selectNext(extend?: boolean, focusOnly?: boolean): void;
  selectPrev(extend?: boolean, focusOnly?: boolean): void;
  copySelection(): void;
  cutSelection(): void;
  paste(): Promise<void>;
  /** Copies or moves `paths` into `dst` (drag & drop) and reloads panes. */
  dropEntries(paths: string[], dst: string, mode: TransferMode): Promise<void>;
  /** Alt-drag converter: converts `paths` into `target`, reloads the panes
   * showing their folders and surfaces per-file failures on the active pane. */
  convertEntries(paths: string[], target: string): Promise<ConvertReply | null>;
  renameSelection(newName: string): Promise<void>;
  /** Replaces the sort without relisting (used when the config loads). */
  setSort(sort: SortState): void;
  /** Column header click: advances the sort and relists the active tab. */
  toggleSort(key: SortKey): void;
  /** Deletes `paths` sequentially (through the bin unless `permanent`),
   * reporting queue progress through `opJob`; rethrows a failure. */
  deletePaths(paths: string[], permanent: boolean): Promise<void>;
  /** Asks the backend to stop the running transfer of the current job. */
  cancelOpJob(): void;
  /** Surfaces an operation failure on the active pane for the UI to show. */
  setError(message: string): void;
  /** Marks an entry-meta change (note, color, tags) for live meta views. */
  bumpMetaVersion(): void;
}

let nextTabId = 0;

/** Paths that render an in-app page instead of a directory listing. */
function isSpecialPage(path: string): boolean {
  return path === PERSONALIZE_PATH || path === CLEANUP_PATH;
}

/** `listDir` options from the hidden-files flag and the given sort. */
function listOptionsFor(
  showHidden: boolean,
  sort: SortState,
): { showHidden: boolean; sort: SortKey; descending: boolean } {
  return { showHidden, ...sortOptions(sort) };
}

function newPane(path: string): Pane {
  return {
    path,
    entries: [],
    selection: [],
    anchor: null,
    cursor: null,
    filter: "",
    loading: false,
    error: null,
  };
}

function newTab(id: string, path: string): Tab {
  return {
    id,
    panes: [newPane(path)],
    activePaneIndex: 0,
    historyBack: [],
    historyForward: [],
  };
}

/** The pane mouse and keyboard act on; a tab always keeps at least one. */
export function activePaneOf(tab: Tab): Pane {
  const pane = tab.panes[tab.activePaneIndex] ?? tab.panes[0];
  if (pane === undefined) {
    throw new Error("a tab always holds at least one pane");
  }
  return pane;
}

/** Directory a tab shows: the path of its active pane. */
export function tabPath(tab: Tab): string {
  return activePaneOf(tab).path;
}

type PaneSource = Pick<ExplorerState, "tabs" | "activeId">;

/** The active tab, or null with no tabs. */
export function selectActiveTab(state: PaneSource): Tab | null {
  return state.tabs.find((tab) => tab.id === state.activeId) ?? null;
}

/** The pane navigation acts on; null with no tabs. */
export function selectActivePane(state: PaneSource): Pane | null {
  const tab = selectActiveTab(state);
  return tab === null ? null : activePaneOf(tab);
}

const EMPTY_ENTRIES: Entry[] = [];
const EMPTY_SELECTION: string[] = [];

/** Entries a pane shows: its listing narrowed by the quick name filter. */
export function visibleEntries(pane: Pane): Entry[] {
  const needle = (pane.filter ?? "").trim().toLowerCase();
  if (needle === "") {
    return pane.entries;
  }
  return pane.entries.filter((entry) => entry.name.toLowerCase().includes(needle));
}

/** Entries of the active pane. */
export const selectEntries: (state: PaneSource) => Entry[] = (state) =>
  selectActivePane(state)?.entries ?? EMPTY_ENTRIES;

/** Selected paths of the active pane. */
export const selectSelection: (state: PaneSource) => string[] = (state) =>
  selectActivePane(state)?.selection ?? EMPTY_SELECTION;

/** Loading flag of the active pane. */
export const selectLoading: (state: PaneSource) => boolean = (state) =>
  selectActivePane(state)?.loading ?? false;

/** Error of the active pane. */
export const selectError: (state: PaneSource) => string | null = (state) =>
  selectActivePane(state)?.error ?? null;

/** Parent directory of a Windows-style or generic path, null at drive roots. */
export function parentOf(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  // UNC share root "\\server\share": nothing above it.
  const unc = /^[\\/]{2}([^\\/]+)[\\/]([^\\/]+)/.exec(trimmed);
  if (unc !== null) {
    const rootLength = `\\\\${unc[1]}\\${unc[2]}`.length;
    if (trimmed.length <= rootLength) {
      return null;
    }
    const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    return cut < rootLength ? null : trimmed.slice(0, cut);
  }
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (cut <= 0) {
    return null;
  }
  const parent = trimmed.slice(0, cut);
  // "D:" alone is drive-relative; the root is "D:\".
  if (parent.length === 2 && parent[1] === ":") {
    return `${parent}\\`;
  }
  return parent;
}

/** Returns the state with `patch` applied to one pane of one tab. */
function withPane(
  state: ExplorerState,
  tabId: string,
  paneIndex: number,
  patch: Partial<Pane>,
): ExplorerState {
  return {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.id === tabId
        ? {
            ...tab,
            panes: tab.panes.map((pane, i) =>
              i === paneIndex ? { ...pane, ...patch } : pane,
            ),
          }
        : tab,
    ),
  };
}

export const useStore = create<ExplorerState>()((set, get) => {
  /** Patch for the pane navigation acts on; nothing without an active tab. */
  function setPane(patch: Partial<Pane>): void {
    const state = get();
    const tab = selectActiveTab(state);
    if (tab === null) {
      return;
    }
    set((current) => withPane(current, tab.id, tab.activePaneIndex, patch));
  }

  /** Relists every pane (in any tab) whose directory is in `dirs`. */
  async function reloadPanes(dirs: string[], clearSelection = true): Promise<void> {
    const wanted = new Set(dirs.map(dirKey));
    const options = listOptionsFor(get().showHidden, get().sort);
    const tabs = get().tabs;
    for (const tab of tabs) {
      for (let index = 0; index < tab.panes.length; index += 1) {
        const pane = tab.panes[index];
        if (pane === undefined || !wanted.has(dirKey(pane.path))) {
          continue;
        }
        try {
          const entries = await listDir(pane.path, options);
          set((current) =>
            withPane(
              current,
              tab.id,
              index,
              clearSelection
                ? {
                    entries,
                    loading: false,
                    error: null,
                    selection: [],
                    anchor: null,
                    cursor: null,
                  }
                : { entries, loading: false, error: null },
            ),
          );
        } catch (error) {
          set((current) =>
            withPane(current, tab.id, index, {
              loading: false,
              error: String(error),
              entries: [],
              selection: [],
              anchor: null,
              cursor: null,
            }),
          );
        }
      }
    }
  }

  /** Lists `path` into a pane; `record` pushes the previous folder onto the
   * tab's back history (refreshes and history walks do not record). */
  async function loadDirInternal(
    path: string,
    paneIndex: number | undefined,
    record: boolean,
  ): Promise<void> {
    const activeTab = selectActiveTab(get());
    if (activeTab === null) {
      // All tabs closed: navigating somewhere (a drive in the sidebar, the
      // home row) opens a tab for that path; openTab lists it itself.
      await get().openTab(path);
      return;
    }
    const tab = activeTab;
    const target = paneIndex ?? tab.activePaneIndex;
    const previous = tab.panes[target];

    if (
      record &&
      previous !== undefined &&
      previous.path !== path &&
      !isSpecialPage(previous.path) &&
      !isSpecialPage(path)
    ) {
      const back = [...(tab.historyBack ?? []), previous.path];
      set((current) => ({
        ...current,
        tabs: current.tabs.map((item) =>
          item.id === tab.id
            ? { ...item, historyBack: back, historyForward: [] }
            : item,
        ),
      }));
    }

    if (path === "" || isSpecialPage(path)) {
      // The home tab is the dashboard, not a directory: clear the listing
      // and let the UI render the overview for an empty path. Special pages
      // (personalization, cleanup) have no listing either.
      set((current) =>
        withPane(current, tab.id, target, {
          path,
          entries: [],
          selection: [],
          anchor: null,
          cursor: null,
          filter: "",
          loading: false,
          error: null,
        }),
      );
      return;
    }

    set((current) =>
      withPane(current, tab.id, target, { loading: true, error: null }),
    );
    const options = listOptionsFor(get().showHidden, get().sort);
    try {
      const entries = await listDir(path, options);
      set((current) =>
        withPane(current, tab.id, target, {
          entries,
          path,
          filter: "",
          loading: false,
          selection: [],
          anchor: null,
          cursor: null,
        }),
      );
    } catch (error) {
      set((current) =>
        withPane(current, tab.id, target, {
          loading: false,
          error: String(error),
          entries: [],
          selection: [],
          anchor: null,
          cursor: null,
        }),
      );
    }
  }

  // In-flight folder size requests: path → token. A newer request for the same
  // path (fresh refresh after a file operation) supersedes older answers.
  const sizeRequests = new Map<string, number>();
  let nextSizeToken = 0;

  // Operation jobs (copy/move/delete): a counter for job ids and the timer
  // hiding the finished job after its outcome was shown for a moment.
  let nextOpJobId = 0;
  let opJobTimer: ReturnType<typeof setTimeout> | null = null;

  function clearOpJobTimer(): void {
    if (opJobTimer !== null) {
      clearTimeout(opJobTimer);
      opJobTimer = null;
    }
  }

  /** Patches the job with `id`; stale callbacks of older jobs are ignored. */
  function patchOpJob(id: number, patch: Partial<OpJob>): void {
    set((current) =>
      current.opJob !== null && current.opJob.id === id
        ? { opJob: { ...current.opJob, ...patch } }
        : {},
    );
  }

  function startOpJob(job: {
    kind: OpJob["kind"];
    permanent?: boolean;
    paths: string[];
  }): number {
    clearOpJobTimer();
    const id = ++nextOpJobId;
    const first = job.paths[0] ?? "";
    set({
      opJob: {
        id,
        kind: job.kind,
        permanent: job.permanent === true,
        index: 1,
        count: job.paths.length,
        name: baseNameOf(first),
        path: first,
        bytesDone: 0,
        bytesTotal: null,
        opId: null,
        cancelling: false,
        state: "running",
      },
    });
    return id;
  }

  /** Marks the job finished; the panel shows the outcome briefly, then hides. */
  function finishOpJob(id: number, state: OpState, error?: string): void {
    const job = get().opJob;
    if (job === null || job.id !== id) {
      return;
    }
    clearOpJobTimer();
    set({ opJob: { ...job, state, error, cancelling: false } });
    opJobTimer = setTimeout(
      () => {
        opJobTimer = null;
        set((current) =>
          current.opJob !== null && current.opJob.id === id ? { opJob: null } : {},
        );
      },
      state === "error" ? 2400 : 900,
    );
  }

  /** Hooks feeding queue position and byte ticks of a transfer into `opJob`. */
  function queueHooks(id: number): OpsHooks {
    return {
      onItemStart: (opId, index, total, src) => {
        patchOpJob(id, {
          opId,
          index,
          count: total,
          name: baseNameOf(src),
          path: src,
          bytesDone: 0,
          bytesTotal: null,
          cancelling: false,
        });
      },
      onProgress: (progress) => {
        patchOpJob(id, {
          bytesDone: progress.bytesDone,
          bytesTotal: progress.bytesTotal,
        });
      },
    };
  }

  /** Cached folders whose size changes when something inside `dirs` changes:
   * the directories themselves plus every ancestor that is already cached. */
  function affectedSizes(dirs: string[]): string[] {
    const known = get().folderSizes;
    const affected = new Set<string>();
    for (const dir of dirs) {
      let current: string | null = dir;
      for (let depth = 0; current !== null && current !== "" && depth < 64; depth += 1) {
        if (current in known) {
          affected.add(current);
        }
        const parent = parentOf(current);
        if (parent === null || parent === current) {
          break;
        }
        current = parent;
      }
    }
    return [...affected];
  }

  return {
    tabs: [],
    activeId: null,
    clipboard: null,
    opJob: null,
    sort: { ...DEFAULT_SORT },
    showHidden: false,
    folderViews: {},
    folderSizes: {},
    metaVersion: 0,

    setShowHidden: (showHidden) => {
      set({ showHidden });
    },

    setFolderViews: (views) => {
      set({ folderViews: { ...views } });
    },

    setFolderView: (path, mode) => {
      if (path === "") {
        return;
      }
      const key = folderViewKey(path);
      set((state) => {
        const previous = state.folderViews[key];
        // Default layout is list; drop the key instead of storing the default.
        if (mode === "list") {
          if (previous === undefined) {
            return state;
          }
          const next = { ...state.folderViews };
          delete next[key];
          return { folderViews: next };
        }
        if (previous === mode) {
          return state;
        }
        return { folderViews: { ...state.folderViews, [key]: mode } };
      });
    },

    toggleHidden: () => {
      const next = !get().showHidden;
      set({ showHidden: next });
      const tab = selectActiveTab(get());
      if (tab === null) {
        return;
      }
      const options = listOptionsFor(next, get().sort);
      for (let index = 0; index < tab.panes.length; index += 1) {
        const pane = tab.panes[index];
        if (pane === undefined || pane.path === "" || isSpecialPage(pane.path)) {
          continue;
        }
        void listDir(pane.path, options)
          .then((entries) => {
            set((current) =>
              withPane(current, tab.id, index, {
                entries,
                loading: false,
                error: null,
                selection: [],
                anchor: null,
                cursor: null,
              }),
            );
          })
          .catch((error: unknown) => {
            set((current) =>
              withPane(current, tab.id, index, {
                loading: false,
                error: String(error),
              }),
            );
          });
      }
    },

    requestDirSizes: (paths, fresh = false) => {
      const known = get().folderSizes;
      const wanted: string[] = [];
      const seen = new Set<string>();
      for (const path of paths) {
        if (seen.has(path)) {
          continue;
        }
        seen.add(path);
        if (!fresh && (path in known || sizeRequests.has(path))) {
          continue;
        }
        wanted.push(path);
      }
      if (wanted.length === 0) {
        return;
      }
      if (fresh) {
        set((current) => {
          const next = { ...current.folderSizes };
          for (const path of wanted) {
            delete next[path];
          }
          return { folderSizes: next };
        });
      }
      const tokens = wanted.map((path) => {
        const token = ++nextSizeToken;
        sizeRequests.set(path, token);
        return [path, token] as const;
      });
      dirSizes(wanted, fresh)
        .then((sizes) => {
          const updates: Record<string, number> = {};
          let any = false;
          for (const [path, token] of tokens) {
            if (sizeRequests.get(path) !== token) {
              continue;
            }
            sizeRequests.delete(path);
            if (path in sizes) {
              updates[path] = sizes[path] as number;
              any = true;
            }
          }
          if (any) {
            set((current) => ({
              folderSizes: { ...current.folderSizes, ...updates },
            }));
          }
        })
        .catch((error: unknown) => {
          for (const [path, token] of tokens) {
            if (sizeRequests.get(path) === token) {
              sizeRequests.delete(path);
            }
          }
          console.error("fx_dir_sizes failed", error);
        });
    },

    invalidateDirSizes: (dirs) => {
      const affected = affectedSizes(dirs);
      if (affected.length > 0) {
        get().requestDirSizes(affected, true);
      }
    },

    openTab: async (path) => {
      const existing = get().tabs.find((tab) => tabPath(tab) === path);
      if (existing !== undefined) {
        set({ activeId: existing.id });
      } else {
        const id = `tab-${++nextTabId}`;
        set({ tabs: [...get().tabs, newTab(id, path)], activeId: id });
      }
      await get().loadDir(path);
    },

    openTargets: async (targets) => {
      for (const target of targets) {
        await get().openTab(target.dir);
        if (target.select !== null) {
          get().select(target.select);
        }
      }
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
        void get().loadDir(tabPath(active));
      }
      // With no tab left there is no pane to clear: the workspace renders none.
    },

    activateTab: (id) => {
      set({ activeId: id });
      const tab = get().tabs.find((item) => item.id === id);
      if (tab !== undefined) {
        void get().loadDir(tabPath(tab));
      }
    },

    splitToggle: () => {
      const state = get();
      const index = state.tabs.findIndex((tab) => tab.id === state.activeId);
      const tab = state.tabs[index];
      const first = tab?.panes[0];
      if (tab === undefined || first === undefined) {
        return;
      }

      if (tab.panes.length === 1) {
        // The second pane opens on the active pane's directory.
        const path = tabPath(tab);
        set((current) => ({
          ...current,
          tabs: current.tabs.map((item, i) =>
            i === index ? { ...item, panes: [first, newPane(path)] } : item,
          ),
        }));
        void get().loadDir(path, 1);
      } else {
        // Collapsing keeps the first pane and returns focus to it.
        set((current) => ({
          ...current,
          tabs: current.tabs.map((item, i) =>
            i === index
              ? { ...item, panes: [first], activePaneIndex: 0 as const }
              : item,
          ),
        }));
      }
    },

    focusPane: (paneIndex) => {
      set((state) => {
        const index = state.tabs.findIndex((tab) => tab.id === state.activeId);
        const tab = state.tabs[index];
        if (
          tab === undefined ||
          tab.panes[paneIndex] === undefined ||
          tab.activePaneIndex === paneIndex
        ) {
          return state;
        }
        return {
          ...state,
          tabs: state.tabs.map((item, i) =>
            i === index ? { ...item, activePaneIndex: paneIndex } : item,
          ),
        };
      });
    },

    loadDir: (path, paneIndex) => loadDirInternal(path, paneIndex, true),

    goBack: async () => {
      const tab = selectActiveTab(get());
      if (tab === null) {
        return;
      }
      const pane = activePaneOf(tab);
      const back = tab.historyBack ?? [];
      const target = back[back.length - 1];
      if (target === undefined) {
        return;
      }
      const forward = [pane.path, ...(tab.historyForward ?? [])];
      set((current) => ({
        ...current,
        tabs: current.tabs.map((item) =>
          item.id === tab.id
            ? { ...item, historyBack: back.slice(0, -1), historyForward: forward }
            : item,
        ),
      }));
      await loadDirInternal(target, tab.activePaneIndex, false);
    },

    goForward: async () => {
      const tab = selectActiveTab(get());
      if (tab === null) {
        return;
      }
      const pane = activePaneOf(tab);
      const forward = tab.historyForward ?? [];
      const target = forward[0];
      if (target === undefined) {
        return;
      }
      const back = [...(tab.historyBack ?? []), pane.path];
      set((current) => ({
        ...current,
        tabs: current.tabs.map((item) =>
          item.id === tab.id
            ? { ...item, historyBack: back, historyForward: forward.slice(1) }
            : item,
        ),
      }));
      await loadDirInternal(target, tab.activePaneIndex, false);
    },

    setFilter: (filter) => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      setPane({ filter, selection: [], anchor: null, cursor: null });
    },

    activateEntry: async (entry) => {
      if (entry.kind === "file") {
        // Launch with the system default handler: the explorer shows
        // directories, files open in their apps.
        await openEntry(entry.path);
        return;
      }
      // A symlink may lead anywhere; `list_dir` rejects the file targets and the
      // error lands in state for the UI to show.
      await get().loadDir(entry.path);
    },

    goUp: async () => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const parent = parentOf(pane.path);
      if (parent !== null) {
        await get().loadDir(parent);
      }
    },

    select: (path) => {
      setPane({ selection: [path], anchor: path, cursor: path });
    },

    toggleSelection: (path) => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const selected = pane.selection.includes(path)
        ? pane.selection.filter((item) => item !== path)
        : [...pane.selection, path];
      setPane({ selection: selected, anchor: path, cursor: path });
    },

    selectRange: (path) => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const visible = visibleEntries(pane);
      const anchor = pane.anchor ?? pane.cursor ?? path;
      setPane({
        selection: rangePaths(visible, anchor, path),
        anchor,
        cursor: path,
      });
    },

    selectAll: () => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const visible = visibleEntries(pane);
      const first = visible[0]?.path ?? null;
      const last = visible[visible.length - 1]?.path ?? null;
      setPane({
        selection: visible.map((entry) => entry.path),
        anchor: first,
        cursor: last,
      });
    },

    clearSelection: () => {
      setPane({ selection: [], anchor: null, cursor: null });
    },

    selectPaths: (paths) => {
      setPane({
        selection: [...paths],
        anchor: paths[0] ?? null,
        cursor: paths[paths.length - 1] ?? null,
      });
    },

    selectNext: (extend = false, focusOnly = false) => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const visible = visibleEntries(pane);
      const from = pane.cursor ?? pane.selection[pane.selection.length - 1] ?? null;
      const next = movedCursor(visible, from, +1);
      if (next === null) {
        return;
      }
      if (focusOnly) {
        // Ctrl+arrow: move the focus ring without touching the selection.
        setPane({ cursor: next });
        return;
      }
      if (extend && pane.anchor !== null) {
        setPane({
          selection: rangePaths(visible, pane.anchor, next),
          cursor: next,
        });
      } else {
        setPane({ selection: [next], anchor: next, cursor: next });
      }
    },

    selectPrev: (extend = false, focusOnly = false) => {
      const pane = selectActivePane(get());
      if (pane === null) {
        return;
      }
      const visible = visibleEntries(pane);
      const from = pane.cursor ?? pane.selection[0] ?? null;
      const prev = movedCursor(visible, from, -1);
      if (prev === null) {
        return;
      }
      if (focusOnly) {
        setPane({ cursor: prev });
        return;
      }
      if (extend && pane.anchor !== null) {
        setPane({
          selection: rangePaths(visible, pane.anchor, prev),
          cursor: prev,
        });
      } else {
        setPane({ selection: [prev], anchor: prev, cursor: prev });
      }
    },

    copySelection: () => {
      const pane = selectActivePane(get());
      if (pane === null || pane.selection.length === 0) {
        return;
      }
      const paths = [...pane.selection];
      set({ clipboard: { mode: "copy", paths } });
      // Mirror the selection into the system clipboard so Explorer/other apps
      // can paste the files too.
      void clipboardWriteFiles(paths, false).catch((error: unknown) => {
        console.error("fx_clipboard_write_files failed", error);
      });
    },

    cutSelection: () => {
      const pane = selectActivePane(get());
      if (pane === null || pane.selection.length === 0) {
        return;
      }
      const paths = [...pane.selection];
      set({ clipboard: { mode: "cut", paths } });
      void clipboardWriteFiles(paths, true).catch((error: unknown) => {
        console.error("fx_clipboard_write_files failed", error);
      });
    },

    paste: async () => {
      const state = get();
      const clipboard = state.clipboard;
      const pane = selectActivePane(state);
      if (pane === null) {
        return;
      }

      const dst = pane.path;
      if (dst === "") {
        // The home dashboard is not a directory: nowhere to paste into.
        return;
      }
      if (clipboard === null) {
        // No in-app clipboard: fall back to files copied in Explorer/desktop.
        let external: string[] = [];
        try {
          external = await clipboardFiles();
        } catch (error) {
          console.error("fx_clipboard_files failed", error);
          return;
        }
        if (external.length > 0) {
          await get().dropEntries(external, dst, "copy");
        }
        return;
      }
      // Dropping a folder into itself (or its own subtree) would loop forever;
      // the core would not catch this, so refuse before any API call.
      const insideItself = clipboard.paths.some(
        (path) => dst === path || dst.startsWith(`${path}\\`) || dst.startsWith(`${path}/`),
      );
      if (insideItself) {
        setPane({ error: "Нельзя вставить папку внутрь самой себя" });
        return;
      }

      const kind = clipboard.mode === "copy" ? "copy" : "move";
      const jobId = startOpJob({ kind, paths: clipboard.paths });
      let outcome: OpState = "done";
      let failure: string | null = null;
      try {
        const statuses = await runOps(kind, clipboard.paths, dst, queueHooks(jobId));
        if (statuses.includes("cancelled")) {
          outcome = "cancelled";
        } else if (clipboard.mode === "cut") {
          // A cut-paste consumes the clipboard, a copy-paste keeps it for re-use.
          set({ clipboard: null });
        }
      } catch (error) {
        outcome = "error";
        failure = String(error);
      } finally {
        finishOpJob(jobId, outcome, failure ?? undefined);
        const touched = new Set<string>([dst]);
        for (const path of clipboard.paths) {
          const parent = parentOf(path);
          if (parent !== null) {
            touched.add(parent);
          }
        }
        get().invalidateDirSizes([...touched]);
        await get().loadDir(dst);
      }
      // loadDir resets `error`, so the operation failure is applied after it.
      if (failure !== null) {
        setPane({ error: failure });
      }
    },

    dropEntries: async (paths, dst, mode) => {
      if (paths.length === 0 || dst === "") {
        return;
      }
      if (paths.some((path) => isInsideOrSame(path, dst))) {
        setPane({ error: "Нельзя вставить папку внутрь самой себя" });
        return;
      }
      const moving = droppablePaths(paths, dst);
      if (moving.length === 0) {
        return;
      }
      const kind = mode === "copy" ? "copy" : "move";
      const jobId = startOpJob({ kind, paths: moving });
      let outcome: OpState = "done";
      let failure: string | null = null;
      try {
        const statuses = await runOps(kind, moving, dst, queueHooks(jobId));
        if (statuses.includes("cancelled")) {
          outcome = "cancelled";
        }
      } catch (error) {
        outcome = "error";
        failure = String(error);
      } finally {
        finishOpJob(jobId, outcome, failure ?? undefined);
      }
      const dirs = new Set<string>([dst]);
      for (const path of moving) {
        const parent = parentDir(path);
        if (parent !== null) {
          dirs.add(parent);
        }
      }
      get().invalidateDirSizes([...dirs]);
      await reloadPanes([...dirs]);
      if (failure !== null) {
        setPane({ error: failure });
      }
    },

    deletePaths: async (paths, permanent) => {
      if (paths.length === 0) {
        return;
      }
      const targets = [...paths];
      const jobId = startOpJob({ kind: "delete", permanent, paths: targets });
      let outcome: OpState = "done";
      let failure: string | undefined;
      try {
        await deleteEntries(targets, permanent, {
          onItemStart: (index, total, src) => {
            patchOpJob(jobId, {
              index,
              count: total,
              name: baseNameOf(src),
              path: src,
              bytesDone: 0,
              bytesTotal: null,
            });
          },
        });
      } catch (error) {
        outcome = "error";
        failure = String(error);
        throw error;
      } finally {
        finishOpJob(jobId, outcome, failure);
      }
    },

    cancelOpJob: () => {
      const job = get().opJob;
      if (
        job === null ||
        job.opId === null ||
        job.cancelling ||
        job.state !== "running"
      ) {
        return;
      }
      const opId = job.opId;
      patchOpJob(job.id, { cancelling: true });
      void cancelOp(opId).catch((error: unknown) => {
        console.error("fx_cancel_op failed", error);
        patchOpJob(job.id, { cancelling: false });
      });
    },

    convertEntries: async (paths, target) => {
      if (paths.length === 0) {
        return null;
      }
      let reply: ConvertReply;
      try {
        reply = await convertFiles(paths, target);
      } catch (error) {
        setPane({ error: String(error) });
        return null;
      }
      const dirs = new Set<string>();
      for (const output of reply.converted) {
        const parent = parentDir(output);
        if (parent !== null) {
          dirs.add(parent);
        }
      }
      if (dirs.size > 0) {
        get().invalidateDirSizes([...dirs]);
        await reloadPanes([...dirs]);
      }
      if (reply.failed.length > 0) {
        const first = reply.failed[0];
        const more =
          reply.failed.length > 1
            ? ` и ещё ${reply.failed.length - 1}`
            : "";
        setPane({ error: `Не удалось конвертировать: ${first?.error ?? ""}${more}` });
      }
      return reply;
    },

    renameSelection: async (newName) => {
      const pane = selectActivePane(get());
      if (pane === null || pane.selection.length !== 1) {
        return;
      }
      const selection = pane.selection[0];
      if (selection === undefined) {
        return;
      }
      const dst = pane.path;

      let failure: string | null = null;
      try {
        await renameEntry(selection, newName);
      } catch (error) {
        failure = String(error);
      } finally {
        await get().loadDir(dst);
      }
      if (failure !== null) {
        setPane({ error: failure });
      }
    },

    setSort: (sort) => {
      set({ sort: { ...sort } });
    },

    toggleSort: (key) => {
      const next = nextSort(get().sort, key);
      set({ sort: next });
      const tab = selectActiveTab(get());
      if (tab === null) {
        return;
      }
      const options = listOptionsFor(get().showHidden, next);
      for (let index = 0; index < tab.panes.length; index += 1) {
        const pane = tab.panes[index];
        if (pane === undefined || pane.path === "" || isSpecialPage(pane.path)) {
          continue;
        }
        void listDir(pane.path, options)
          .then((entries) => {
            set((current) =>
              withPane(current, tab.id, index, {
                entries,
                loading: false,
                error: null,
              }),
            );
          })
          .catch((error: unknown) => {
            set((current) =>
              withPane(current, tab.id, index, {
                loading: false,
                error: String(error),
              }),
            );
          });
      }
    },

    setError: (message) => {
      setPane({ error: message });
    },

    bumpMetaVersion: () => {
      set((state) => ({ metaVersion: state.metaVersion + 1 }));
    },
  };
});

/** Directory key for comparisons: backslashes, no trailing separator, lower. */
function dirKey(path: string): string {
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/** Moves the keyboard cursor by `delta` rows, clamping at both ends. */
function movedCursor(
  entries: Entry[],
  cursor: string | null,
  delta: number,
): string | null {
  if (entries.length === 0) {
    return null;
  }
  const found = cursor === null ? -1 : entries.findIndex((entry) => entry.path === cursor);
  // From "nothing selected" down starts at the first row, up at the last.
  const index = found !== -1 ? found : delta > 0 ? -1 : entries.length;
  const next = Math.min(entries.length - 1, Math.max(0, index + delta));
  return entries[next]?.path ?? null;
}

/** All entry paths between `anchor` and `target` (listing order, inclusive). */
function rangePaths(entries: Entry[], anchor: string | null, target: string): string[] {
  const to = entries.findIndex((entry) => entry.path === target);
  if (to === -1) {
    return [target];
  }
  const from = anchor === null ? -1 : entries.findIndex((entry) => entry.path === anchor);
  const start = from === -1 ? to : from;
  const low = Math.min(start, to);
  const high = Math.max(start, to);
  return entries.slice(low, high + 1).map((entry) => entry.path);
}
