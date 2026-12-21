import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ContextMenu } from "./components/ContextMenu";
import { DragLayer } from "./components/DragLayer";
import { PromptDialog } from "./components/PromptDialog";
import { PluginReviewDialog } from "./components/PluginReviewDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import {
  applyThemeByName,
  currentThemeName,
  register,
  run,
  setBookmarksBridge,
  setMetaPanelBridge,
  unregister,
} from "./commands/registry";
import { CommandPalette } from "./commands/CommandPalette";
import {
  loadAppConfig,
  persistConfig,
  flushConfig,
  rememberAcceptedPlugins,
  rememberBookmarks,
  rememberKeymap,
  rememberFolderViews,
  rememberPersonalize,
  rememberShowHidden,
  rememberSidebarCollapsed,
  rememberSort,
  snapshotConfig,
} from "./config/config";
import { addBookmark, removeBookmark } from "./bookmarks/bookmarks";
import { viewModeFor } from "./grid/grid";
import { attachGlassBend } from "./glass/bend";
import { HomeView } from "./components/HomeView";
import { CleanupView } from "./components/CleanupView";
import { PersonalizeView } from "./components/PersonalizeView";
import { CLEANUP_PATH } from "./cleanup/cleanup";
import {
  DEFAULT_PERSONALIZE,
  PERSONALIZE_PATH,
  acrylicTint,
  applyPersonalize,
  normalizeSettings,
  settingsToRecord,
  veilFilter,
  wallpaperOf,
  type PersonalizeSettings,
} from "./personalize/personalize";
import { wallpaperFitMode } from "./personalize/fit";
import { resolveWallpaper } from "./personalize/wallpaper";
import { Sidebar } from "./components/Sidebar";
import { Toolbar } from "./components/Toolbar";
import { startupOverrides, serializeIni } from "./hotkeys/ini";
import { previewKind } from "./preview/kind";
import { FileList } from "./components/FileList";
import { OpPanel } from "./components/OpPanel";
import { PreviewPane } from "./components/PreviewPane";
import { SearchOverlay } from "./components/SearchOverlay";
import { Tabs } from "./components/Tabs";
import { TitleBar } from "./components/TitleBar";
import { TooltipLayer } from "./components/TooltipLayer";
import {
  clipboardFiles,
  clipboardRead,
  clipboardWrite,
  createDir,
  DRAG_OUT_DONE_EVENT,
  listDrives,
  loadHotkeys,
  openNewWindow,
  OP_DONE_EVENT,
  OP_ERROR_EVENT,
  revealPath,
  saveHotkeys,
  shellContextMenu,
  showProperties,
  startupArgs,
  type Drive,
  type Entry,
  type SortKey,
  type WeWallpaper,
  weLibrary,
  weSceneFrame,
  type StartupTarget,
} from "./fs/api";
import {
  buildBackgroundMenu,
  buildEntryMenu,
  buildTextMenu,
  type MenuItem,
} from "./menu/menu";
import { type OpDoneEvent, type OpErrorEvent } from "./fs/ops";
import { useKeymap } from "./keyboard/useKeymap";
import { acceptPlugin, registerRescanCommand, rescanPlugins, setReviewBridge, startPluginEvents } from "./plugins/host";
import type { PluginRescanInfo } from "./plugins/bridge";
import { ACTION_DEFAULTS, resolveChords } from "./settings/actions";
import { sortFoldersBySize } from "./state/sort";
import {
  externalDragDrop,
  externalDragEnter,
  externalDragLeave,
  externalDragOver,
  setConvertHandler,
} from "./dnd/dragController";
import {
  parentOf,
  selectActivePane,
  selectEntries,
  selectError,
  selectLoading,
  selectSelection,
  useStore,
  visibleEntries,
} from "./state/store";
import "./app.css";

/** Chords for registry commands; the config keymap overrides these. */
const DEFAULT_COMMAND_KEYMAP: Record<string, string> = {
  "theme.toggle": "Ctrl+Shift+T",
};

type Dialog = { kind: "delete" } | { kind: "mkdir" } | null;

/** What the app-styled context menu was opened for. */
type MenuTarget =
  | { kind: "entry"; entry: Entry }
  | { kind: "background" }
  | { kind: "text" };

interface MenuState {
  x: number;
  y: number;
  target: MenuTarget;
}

/** Human-readable line for the status bar during a transfer. */const COMMAND_RUNNERS: Record<string, () => void> = {
  "theme.toggle": () => {
    run("theme.toggle");
  },
  "tab.close": () => {
    run("tab.close");
  },
  "tab.newHome": () => {
    run("tab.newHome");
  },
  "dir.up": () => {
    run("dir.up");
  },
};

/** Lifetime of a plugin-result toast in the status bar. */
const TOAST_HIDE_MS = 5000;

export default function App() {
  const tabs = useStore((state) => state.tabs);
  const activeId = useStore((state) => state.activeId);
  const activePane = useStore(selectActivePane);
  const entries = useStore(selectEntries);
  const selection = useStore(selectSelection);
  const loading = useStore(selectLoading);
  const error = useStore(selectError);
  const openTab = useStore((state) => state.openTab);
  const closeTab = useStore((state) => state.closeTab);
  const activateTab = useStore((state) => state.activateTab);
  const activateEntry = useStore((state) => state.activateEntry);
  const goUp = useStore((state) => state.goUp);
  const select = useStore((state) => state.select);
  const toggleSelect = useStore((state) => state.toggleSelection);
  const selectRange = useStore((state) => state.selectRange);
  const selectAll = useStore((state) => state.selectAll);
  const selectPaths = useStore((state) => state.selectPaths);
  const clearSelection = useStore((state) => state.clearSelection);
  const selectNext = useStore((state) => state.selectNext);
  const selectPrev = useStore((state) => state.selectPrev);
  const copySelection = useStore((state) => state.copySelection);
  const cutSelection = useStore((state) => state.cutSelection);
  const paste = useStore((state) => state.paste);
  const convertEntries = useStore((state) => state.convertEntries);
  const splitToggle = useStore((state) => state.splitToggle);
  const focusPane = useStore((state) => state.focusPane);
  const clipboard = useStore((state) => state.clipboard);
  // Files copied in Explorer/other apps live only in the system clipboard;
  // probe it on focus and slowly while open so "Вставить" enables itself.
  const [systemClip, setSystemClip] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      clipboardFiles()
        .then((files) => {
          if (!cancelled) {
            setSystemClip(files.length > 0);
          }
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 3000);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, []);
  const sort = useStore((state) => state.sort);
  const showHidden = useStore((state) => state.showHidden);
  const folderViews = useStore((state) => state.folderViews);
  const folderSizes = useStore((state) => state.folderSizes);

  const [configKeymap, setConfigKeymap] = useState<Record<string, string>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reviewPlugin, setReviewPlugin] = useState<PluginRescanInfo | null>(null);
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [drives, setDrives] = useState<Drive[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const textTargetRef = useRef<HTMLElement | null>(null);
  const [hasMetaContent, setHasMetaContent] = useState(false);
  const [forcePreviewOpen, setForcePreviewOpen] = useState(false);
  /** Preview dock folded into the small side droplet; a new selection opens it again. */
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const previewDrag = useRef<{ x: number; dx: number } | null>(null);
  const [personalize, setPersonalize] = useState<PersonalizeSettings>(DEFAULT_PERSONALIZE);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Installed Wallpaper Engine workshop items for the wallpaper picker.
  const [weLib, setWeLib] = useState<WeWallpaper[]>([]);
  useEffect(() => {
    let cancelled = false;
    weLibrary()
      .then((items) => {
        if (!cancelled) {
          setWeLib(items);
        }
      })
      .catch((error: unknown) => {
        console.error("fx_we_library failed", error);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [homePath, setHomePath] = useState<string | null>(null);
  /** Row path being renamed inline (F2 / context menu) and the Ctrl+L signal. */
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [pathEditSignal, setPathEditSignal] = useState(0);

  // The path bar and search work on the pane navigation acts on.
  const activePath = activePane?.path ?? "";
  const activeViewMode = viewModeFor(folderViews, activePath);
  // Several rows can be selected; the preview and single-target dialogs work
  // off the first one (in listing order). `selectionKey` lets effects depend
  // on the selected set instead of an array identity.
  const selectionKey = selection.join("\u0000");
  const selectedEntries = entries.filter((entry) => selection.includes(entry.path));
  const selectedEntry = selectedEntries[0] ?? null;
  const singleSelection = selection.length === 1 ? selectedEntry : null;
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;
  const panes = activeTab?.panes ?? [];
  // The preview dock slides in only when there is something to show: a
  // previewable entry (image/text), a record with meta (note/tags/color) or
  // an explicit "Заметки и теги" command from the palette.
  const previewVisible =
    selectedEntry !== null &&
    (previewKind(selectedEntry) !== "none" || hasMetaContent || forcePreviewOpen);
  // An empty active path is the home tab: the dashboard replaces the listing.
  const isHome = activePath === "";
  // Leaving the home dashboard slides the full toolbar back in.
  const [toolbarReveal, setToolbarReveal] = useState(0);
  const wasHomeRef = useRef(isHome);
  useEffect(() => {
    if (wasHomeRef.current && !isHome) {
      setToolbarReveal((count) => count + 1);
    }
    wasHomeRef.current = isHome;
  }, [isHome]);
  const isPersonalize = activePath === PERSONALIZE_PATH;
  const isCleanup = activePath === CLEANUP_PATH;
  const filterActive = (activePane?.filter ?? "") !== "";
  const visibleCount =
    activePane === null ? entries.length : visibleEntries(activePane).length;

  /** Commits an inline rename: ignores an empty or unchanged name. */
  function finishRename(path: string, newName: string): void {
    setRenamingPath(null);
    const store = useStore.getState();
    const paneNow = selectActivePane(store);
    const entryNow = paneNow?.entries.find((item) => item.path === path);
    const trimmed = newName.trim();
    if (entryNow === undefined || trimmed === "" || trimmed === entryNow.name) {
      return;
    }
    store.select(path);
    void store.renameSelection(trimmed);
  }

  // Snell refraction on the glass: the floating panels of `glass-clear` (the
  // toolbar, the preview dock and the command palette) bend the content
  // behind them.
  const stageRef = useRef<HTMLDivElement>(null);
  const [themeName, setThemeName] = useState(() => currentThemeName());
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeName(currentThemeName()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  // A theme switch rewrites the shared tokens on <html>; re-apply the
  // personalization overrides on top so custom colours survive it.
  useEffect(() => {
    applyPersonalize(personalize);
  }, [themeName, personalize]);
  useEffect(() => {
    if (themeName !== "glass-clear") {
      return;
    }
    const disposers: Array<() => void> = [];
    const stage = stageRef.current;
    if (stage !== null) {
      const toolbar = stage.querySelector<HTMLElement>(".toolbar");
      if (toolbar !== null) {
        disposers.push(
          attachGlassBend(toolbar, {
            radius: 14,
            bezel: 14,
            depth: 24,
            gap: 10,
            ior: 1.5,
            rainbow: 2.6,
            blur: 1.2,
            saturate: 1.3,
          }),
        );
      }
      const preview = stage.querySelector<HTMLElement>(".preview-dock.open .preview");
      if (preview !== null) {
        disposers.push(
          attachGlassBend(preview, {
            radius: 14,
            bezel: 14,
            depth: 16,
            gap: 6,
            ior: 1.5,
            rainbow: 1.2,
            blur: 2.4,
            saturate: 1.2,
          }),
        );
      }
      if (previewCollapsed) {
        const drop = stage.querySelector<HTMLElement>(".preview-drop");
        if (drop !== null) {
          disposers.push(
            attachGlassBend(drop, {
              radius: 12,
              bezel: 12,
              depth: 18,
              gap: 8,
              ior: 1.5,
              rainbow: 2.4,
              blur: 1.2,
              saturate: 1.3,
            }),
          );
        }
      }
    }
    const palette = document.querySelector<HTMLElement>(".palette");
    if (palette !== null) {
      disposers.push(
        attachGlassBend(palette, {
          radius: 22,
          bezel: 22,
          depth: 20,
          gap: 8,
          ior: 1.5,
          rainbow: 1.6,
          blur: 2,
          saturate: 1.2,
        }),
      );
    }
    return () => {
      for (const dispose of disposers) {
        dispose();
      }
    };
  }, [
    themeName,
    activeTab?.id,
    isHome,
    panes.length,
    previewVisible,
    previewCollapsed,
    paletteOpen,
  ]);

  useEffect(() => {
    // A different selection starts collapsed again; the meta flag is re-sent
    // by PreviewPane once the new record's meta is loaded. Depend on the
    // joined key: the selection array gets a new identity on every update.
    setForcePreviewOpen(false);
    setHasMetaContent(false);
    setPreviewCollapsed(false);
  }, [selectionKey]);

  // Swipe the preview dock to the right: the panel folds toward the droplet
  // as the pointer moves (progress drives --fx-p), and a release past the
  // threshold completes the collapse.
  function onPreviewPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, select, a, .preview__body") !== null) {
      return;
    }
    previewDrag.current = { x: event.clientX, dx: 0 };
    event.currentTarget.classList.add("preview-dock__inner--dragging");
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPreviewPointerMove(event: PointerEvent<HTMLDivElement>): void {
    const drag = previewDrag.current;
    if (drag === null) {
      return;
    }
    drag.dx = Math.max(0, event.clientX - drag.x);
    const progress = Math.min(1, drag.dx / 140);
    event.currentTarget.style.setProperty("--fx-p", progress.toFixed(3));
  }

  function endPreviewDrag(event: PointerEvent<HTMLDivElement>, collapse: boolean): void {
    const drag = previewDrag.current;
    if (drag === null) {
      return;
    }
    previewDrag.current = null;
    event.currentTarget.classList.remove("preview-dock__inner--dragging");
    event.currentTarget.style.removeProperty("--fx-p");
    if (collapse && drag.dx > 60) {
      setPreviewCollapsed(true);
    }
  }

  useEffect(() => {
    setMetaPanelBridge({ open: () => setForcePreviewOpen(true) });
    return () => setMetaPanelBridge(null);
  }, []);

  useEffect(() => {
    void (async () => {
      const config = await loadAppConfig();
      // hotkeys.ini is the source of truth for keymap deviations; a missing
      // file seeds itself once from the legacy config.keymap.
      const iniText = await loadHotkeys().catch(() => "");
      const { overrides: keymapOverrides, seedNeeded } = startupOverrides(
        config.keymap,
        iniText,
      );
      if (seedNeeded || iniText.trim() === "") {
        // Seed the file (or create an empty one) so hand edits have a home
        // from the first launch onward.
        void saveHotkeys(serializeIni(keymapOverrides)).catch((err) => {
          console.error("hotkeys seed failed", err);
        });
      }
      rememberKeymap(keymapOverrides);
      rememberBookmarks(config.bookmarks);
      rememberAcceptedPlugins(config.acceptedPlugins);
      rememberSort(config.sort);
      useStore.getState().setSort(config.sort);
      rememberShowHidden(config.showHidden);
      useStore.getState().setShowHidden(config.showHidden);
      rememberFolderViews(config.folderViews);
      useStore.getState().setFolderViews(config.folderViews);
      rememberSidebarCollapsed(config.sidebarCollapsed);
      setSidebarCollapsed(config.sidebarCollapsed);
      setBookmarks(config.bookmarks);
      if (!applyThemeByName(config.theme)) {
        // Unknown name in the config: silently stay on the default theme.
        applyThemeByName("glass-clear");
      }
      const custom = normalizeSettings(config.personalize);
      setPersonalize(custom);
      applyPersonalize(custom);
      rememberPersonalize(settingsToRecord(custom));
      setConfigKeymap(keymapOverrides);

      for (const path of config.tabs) {
        await openTab(path);
      }

      let home: string | null = null;
      try {
        home = await invoke<string>("fx_home_dir");
        setHomePath(home);
      } catch (err) {
        console.error("fx_home_dir failed", err);
      }

      const state = useStore.getState();
      if (state.tabs.length === 0) {
        // Fresh config without tabs: start on the home dashboard.
        await openTab("");
      } else {
        const index = Math.min(
          Math.max(config.activeTabIndex, 0),
          state.tabs.length - 1,
        );
        const target = state.tabs[index];
        if (target !== undefined && target.id !== state.activeId) {
          activateTab(target.id);
        }
      }

      // Paths passed on the command line (Explorer's "Открыть в Fial Explorer")
      // open as tabs; a file argument opens its folder and selects the file.
      const targets = await startupArgs().catch(() => []);
      await useStore.getState().openTargets(targets);

      // Plugins: one rescan at startup loads the accepted ones into the
      // sandbox and adds palette commands for the rest.
      await rescanPlugins();
    })();
  }, [openTab, activateTab]);

  // Drive roots load once per session, but free space drifts: deletions, the
  // recycle bin and system cleanups change it under our feet. The row is
  // refreshed when the window regains focus, on a slow interval and after
  // disk-mutating operations; a failed listing keeps the row empty instead of
  // raising an error the user can do nothing about.
  useEffect(() => {
    let cancelled = false;
    const refresh = (): void => {
      listDrives()
        .then((list) => {
          if (!cancelled) {
            setDrives(list);
          }
        })
        .catch(() => {});
    };
    refresh();

    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 30_000);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, []);

  /** Refreshes drive stats once a disk-mutating operation has settled. */
  function refreshDrives(): void {
    listDrives()
      .then(setDrives)
      .catch(() => {});
  }

  // The palette command opens the settings dialog; re-registered on remounts.
  useEffect(() => {
    register({
      id: "settings.keys",
      title: "Горячие клавиши",
      run: () => setSettingsOpen(true),
    });
    return () => unregister("settings.keys");
  }, []);

  // The palette's "Новое окно" command: a separate explorer window on the
  // folder this window shows (the active pane), like the context-menu verb.
  useEffect(() => {
    register({
      id: "window.new",
      title: "Новое окно",
      run: () => {
        const pane = selectActivePane(useStore.getState());
        const folder = pane !== null && pane.path !== "" ? pane.path : null;
        runShellAction(openNewWindow(folder));
      },
    });
    return () => unregister("window.new");
  }, []);

  // The palette's hidden-files toggle: the same switch as Ctrl+H.
  useEffect(() => {
    register({
      id: "view.hidden",
      title: "Показать/скрыть скрытые",
      run: () => toggleHiddenFiles(),
    });
    return () => unregister("view.hidden");
  }, []);

  // The palette command opening the junk cleanup page.
  useEffect(() => {
    register({
      id: "tools.cleanup",
      title: "Очистка мусора",
      run: () => void useStore.getState().loadDir(CLEANUP_PATH),
    });
    return () => unregister("tools.cleanup");
  }, []);

  // The plugin rescan palette command; re-registered on remounts.
  useEffect(() => {
    return registerRescanCommand();
  }, []);

  // The palette's accept commands open the review dialog through this bridge;
  // the config is only written when the user confirms in the dialog.
  useEffect(() => {
    setReviewBridge((plugin) => setReviewPlugin(plugin));
    return () => setReviewBridge(null);
  }, []);

  // Sandbox replies: plugin-commands become palette commands (see host.ts),
  // plugin-result is shown as a status-bar toast for five seconds.
  useEffect(() => {
    let disposeEvents: (() => void) | null = null;
    void (async () => {
      disposeEvents = await startPluginEvents((text) => {
        setToast(text);
        window.setTimeout(() => {
          setToast((current) => (current === text ? null : current));
        }, TOAST_HIDE_MS);
      });
    })();
    return () => disposeEvents?.();
  }, []);

  // A second launch does not start another process: the running instance is
  // focused and receives the new launch's paths (Explorer verb, CLI) here.
  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | null = null;
    void listen<StartupTarget[]>("fx://open-targets", (event) => {
      const targets = Array.isArray(event.payload) ? event.payload : [];
      if (targets.length > 0) {
        void useStore.getState().openTargets(targets);
      }
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        dispose = unlisten;
      }
    });
    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  // Closing the window flushes a config save still waiting in the debounce
  // and only then closes for real; the backend exits the process once the
  // main window is destroyed (the hidden plugin sandbox would keep it alive).
  useEffect(() => {
    let closing = false;
    let dispose: (() => void) | null = null;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (closing) {
          return;
        }
        event.preventDefault();
        void flushConfig().finally(() => {
          closing = true;
          void getCurrentWindow().close();
        });
      })
      .then((unlisten) => {
        dispose = unlisten;
      });
    return () => dispose?.();
  }, []);

  // Tab changes land in the persisted config (debounced, see persistConfig).
  // snapshotConfig carries theme, keymap and bookmarks in every save, so the
  // debounced burst cannot drop any of them.
  useEffect(() => {
    return useStore.subscribe((state, prevState) => {
      if (state.tabs !== prevState.tabs || state.activeId !== prevState.activeId) {
        persistConfig(() => snapshotConfig(currentThemeName()));
      }
    });
  }, []);

  // Native shell context menu: after it closes the chosen verb may have
  // changed the disk (delete, rename, new folder), so refresh the listing
  // and drive stats. Errors from the menu come as a toast.
  useEffect(() => {
    const disposers: Array<() => void> = [];
    void (async () => {
      disposers.push(
        await listen("fx://context-menu-done", () => {
          const state = useStore.getState();
          const pane = selectActivePane(state);
          if (
            pane !== null &&
            pane.path !== "" &&
            pane.path !== PERSONALIZE_PATH &&
            pane.path !== CLEANUP_PATH
          ) {
            state.invalidateDirSizes([pane.path]);
            void state.loadDir(pane.path);
          }
          refreshDrives();
        }),
      );
      disposers.push(
        await listen<string>("fx://context-menu-error", (event) => {
          const text = event.payload;
          setToast(text);
          window.setTimeout(() => {
            setToast((current) => (current === text ? null : current));
          }, TOAST_HIDE_MS);
        }),
      );
    })();
    return () => {
      for (const dispose of disposers) {
        dispose();
      }
    };
  }, []);

  // A settled transfer changed the disk usage; drive tooltips read it.
  useEffect(() => {
    const disposers: Array<() => void> = [];
    void (async () => {
      disposers.push(
        await listen<OpDoneEvent>(OP_DONE_EVENT, () => {
          refreshDrives();
        }),
      );
      disposers.push(
        await listen<OpErrorEvent>(OP_ERROR_EVENT, () => {
          refreshDrives();
        }),
      );
    })();

    return () => {
      for (const dispose of disposers) {
        dispose();
      }
    };
  }, []);

  // Drag controller calls the toast-aware converter registered here.
  useEffect(() => {
    setConvertHandler((paths, target) => convertDropped(paths, target));
  });
  useEffect(() => () => setConvertHandler(null), []);

  // Native drag-out finished with a MOVE: Rust deleted the source rows, so
  // refresh the visible panes, folder sizes and drive usage.
  useEffect(() => {
    const disposer = listen<{ moved: boolean; paths: string[] }>(
      DRAG_OUT_DONE_EVENT,
      (event) => {
        if (!event.payload.moved) {
          return;
        }
        const state = useStore.getState();
        const activeTab = state.tabs.find((tab) => tab.id === state.activeId) ?? null;
        const dirs = new Set<string>();
        for (const path of event.payload.paths) {
          const parent = parentOf(path);
          if (parent !== null) {
            dirs.add(parent);
          }
        }
        const panes: Array<{ path: string; index: 0 | 1 }> = [];
        if (activeTab !== null) {
          for (let index = 0; index < activeTab.panes.length; index += 1) {
            const pane = activeTab.panes[index];
            if (
              pane === undefined ||
              pane.path === "" ||
              pane.path === PERSONALIZE_PATH ||
              pane.path === CLEANUP_PATH
            ) {
              continue;
            }
            dirs.add(pane.path);
            panes.push({ path: pane.path, index: index === 0 ? 0 : 1 });
          }
        }
        if (dirs.size > 0) {
          state.invalidateDirSizes([...dirs]);
        }
        for (const pane of panes) {
          void state.loadDir(pane.path, pane.index);
        }
        refreshDrives();
      },
    );
    return () => {
      void disposer.then((stop) => stop());
    };
  }, []);

  // Native drops from Explorer/desktop: Tauri's drag-drop events drive the same
  // data-drop-dir zones as the internal pointer drag controller.
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        const dpr = window.devicePixelRatio || 1;
        if (payload.type === "enter") {
          externalDragEnter(
            payload.paths,
            payload.position.x / dpr,
            payload.position.y / dpr,
          );
        } else if (payload.type === "over") {
          externalDragOver(payload.position.x / dpr, payload.position.y / dpr);
        } else if (payload.type === "drop") {
          externalDragDrop(
            payload.paths,
            payload.position.x / dpr,
            payload.position.y / dpr,
          );
        } else {
          externalDragLeave();
        }
      })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          stop = unlisten;
        }
      })
      .catch((error: unknown) => {
        console.error("onDragDropEvent failed", error);
      });
    return () => {
      disposed = true;
      stop?.();
      externalDragLeave();
    };
  }, []);

  /** Applies a new bookmark list to state and the persisted config. */
  function applyBookmarks(next: string[]): void {
    setBookmarks(next);
    rememberBookmarks(next);
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  function addCurrentBookmark(path: string): void {
    if (path === "") {
      // The home dashboard has no folder to bookmark.
      return;
    }
    const next = addBookmark(bookmarks, path);
    if (next !== bookmarks) {
      applyBookmarks(next);
    }
  }

  function removeCurrentBookmark(path: string): void {
    if (!bookmarks.includes(path)) {
      return;
    }
    applyBookmarks(removeBookmark(bookmarks, path));
  }

  // The registry commands reach the bookmark list through this bridge; the
  // effect re-registers on every list change so closures stay current.
  useEffect(() => {
    setBookmarksBridge({
      add: addCurrentBookmark,
      remove: removeCurrentBookmark,
    });
    return () => setBookmarksBridge(null);
    // applyBookmarks closes over the same list state.
  }, [bookmarks]);

  const bindings = useMemo(() => {
    const result: Record<string, () => void> = {};

    // Built-in actions: the chord comes from the defaults overridable by
    // config.keymap (actionId -> chord).
    const actionRunners: Record<string, () => void> = {
      "nav.down": () => selectNext(),
      "nav.up": () => selectPrev(),
      "nav.downExtend": () => selectNext(true),
      "nav.upExtend": () => selectPrev(true),
      "nav.downFocus": () => selectNext(false, true),
      "nav.upFocus": () => selectPrev(false, true),
      "nav.enter": () => {
        if (singleSelection !== null) {
          void activateEntry(singleSelection);
        }
      },
      "nav.upDir": () => void goUp(),
      "nav.back": () => void useStore.getState().goBack(),
      "nav.forward": () => void useStore.getState().goForward(),
      "nav.gotoPath": () => {
        setRenamingPath(null);
        setPathEditSignal((value) => value + 1);
      },
      "tab.close": () => {
        if (activeId !== null) {
          closeTab(activeId);
        }
      },
      "tab.next": () => cycleTab(+1),
      "tab.prev": () => cycleTab(-1),
      "palette.open": () => setPaletteOpen(true),
      "search.open": () => setSearchOpen(true),
      "bookmarks.add": () => run("bookmarks.add"),
      "split.toggle": () => splitToggle(),
      "clip.copy": () => copySelection(),
      "clip.cut": () => cutSelection(),
      "clip.paste": () => void paste(),
      "view.toggleHidden": () => toggleHiddenFiles(),
      "file.rename": () => {
        if (singleSelection !== null) {
          useStore.getState().select(singleSelection.path);
          setRenamingPath(singleSelection.path);
        }
      },
      "file.delete": () => void deleteSelection(false),
      "file.deletePermanent": () => {
        if (selection.length > 0) {
          setDialog({ kind: "delete" });
        }
      },
      "select.all": () => selectAll(),
    };
    for (const [actionId, chord] of Object.entries(
      resolveChords(ACTION_DEFAULTS, configKeymap),
    )) {
      const runner = actionRunners[actionId];
      if (runner !== undefined) {
        result[chord] = runner;
      }
    }

    // Registry commands (theme.toggle and friends): the config keymap still
    // overrides their chords by command id.
    const commandKeymap: Record<string, string> = { ...DEFAULT_COMMAND_KEYMAP };
    for (const [id, chord] of Object.entries(configKeymap)) {
      if (!(id in ACTION_DEFAULTS)) {
        commandKeymap[id] = chord;
      }
    }
    for (const [commandId, chord] of Object.entries(commandKeymap)) {
      const runner = COMMAND_RUNNERS[commandId];
      if (runner !== undefined) {
        result[chord] = runner;
      }
    }
    return result;
    // cycleTab and deleteSelection close over the same deps.
  }, [
    activeId,
    activateEntry,
    closeTab,
    configKeymap,
    copySelection,
    cutSelection,
    entries,
    goUp,
    paste,
    selectAll,
    selectNext,
    selectPrev,
    selection,
    selectionKey,
    singleSelection,
    splitToggle,
    tabs,
  ]);

  // WebView2's own context menu is switched off in main.rs. Editable fields
  // get the app-styled cut/copy/paste menu; file rows and the empty area of
  // the list open their own menus (defaultPrevented here), anything else is
  // swallowed so no browser menu can leak through.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      const target = event.target instanceof HTMLElement ? event.target : null;
      const editable =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
          ? target
          : (target?.closest<HTMLElement>("[contenteditable='true']") ?? null);
      if (editable === null) {
        return;
      }
      textTargetRef.current = editable;
      setMenu({ x: event.clientX, y: event.clientY, target: { kind: "text" } });
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // While the settings dialog, palette, search, a dialog or the plugin review
  // is open, it owns the keyboard; global chords (Enter, arrows, Delete) must
  // not double-fire behind it. While capturing in settings, every key belongs
  // to the capture.
  useKeymap(
    settingsOpen
      ? {}
      : paletteOpen
        ? { Escape: () => setPaletteOpen(false) }
        : searchOpen
          ? { Escape: () => setSearchOpen(false) }
          : menu !== null
            ? { Escape: () => setMenu(null) }
            : dialog !== null
              ? { Escape: () => setDialog(null) }
              : reviewPlugin !== null
                ? {}
                : bindings,
  );

  /** Shows a status-bar toast for a few seconds. */
  function showToast(text: string): void {
    setToast(text);
    window.setTimeout(() => {
      setToast((current) => (current === text ? null : current));
    }, TOAST_HIDE_MS);
  }

  /** Reports a failed shell action (Properties, Explorer, native menu). */
  function runShellAction(action: Promise<void>): void {
    action.catch((err) => {
      console.error("shell action failed", err);
      showToast(String(err));
    });
  }

  /** Copies text to the system clipboard and confirms with a toast. */
  function copyTextToClipboard(text: string, label: string): void {
    clipboardWrite(text)
      .then(() => showToast(`${label}: ${text}`))
      .catch((err) => showToast(String(err)));
  }

  /** Context menu of a file/folder row. */
  function entryMenuItems(entry: Entry): MenuItem[] {    const chords = resolveChords(ACTION_DEFAULTS, configKeymap);
    const multiple = selection.length > 1;
    // Right-clicking an unselected row selects it first (FileList does this);
    // a row inside a multi-selection keeps the whole selection for the verbs.
    const ensureSelected = (): void => {
      if (!selection.includes(entry.path)) {
        select(entry.path);
      }
    };
    return buildEntryMenu({
      isDir: entry.kind === "dir",
      multiple,
      hints: {
        copy: chords["clip.copy"],
        cut: chords["clip.cut"],
        rename: chords["file.rename"],
        remove: chords["file.delete"],
        removePermanent: chords["file.deletePermanent"],
      },
      onOpen: () => {
        select(entry.path);
        void activateEntry(entry);
      },
      onOpenTab: () => void openTab(entry.path),
      onOpenWindow: () => runShellAction(openNewWindow(entry.path)),
      onCopy: () => {
        ensureSelected();
        copySelection();
      },
      onCut: () => {
        ensureSelected();
        cutSelection();
      },
      onCopyPath: () =>
        copyTextToClipboard(
          multiple ? selection.join("\r\n") : entry.path,
          multiple ? "Пути скопированы" : "Путь скопирован",
        ),
      onRename: () => {
        select(entry.path);
        setRenamingPath(entry.path);
      },
      onDelete: () => {
        ensureSelected();
        void deleteSelection(false);
      },
      onDeletePermanent: () => {
        ensureSelected();
        setDialog({ kind: "delete" });
      },
      onProperties: () => runShellAction(showProperties(entry.path)),
      onReveal: () => runShellAction(revealPath(entry.path)),
      onShellMenu: () =>
        runShellAction(
          shellContextMenu(multiple ? [...selection] : [entry.path]),
        ),
    });
  }

  /** Context menu of the empty area of the file list. */
  function backgroundMenuItems(): MenuItem[] {
    return buildBackgroundMenu({
      canPaste: clipboard !== null || systemClip,
      onNewFolder: () => setDialog({ kind: "mkdir" }),
      onPaste: () => void paste(),
      onRefresh: () => void useStore.getState().loadDir(activePath),
      onOpenWindow: () =>
        runShellAction(openNewWindow(activePath === "" ? null : activePath)),
      onCopyPath: () => copyTextToClipboard(activePath, "Путь скопирован"),
      onProperties: () => runShellAction(showProperties(activePath)),
      onReveal: () => runShellAction(revealPath(activePath)),
      onShellMenu: () => runShellAction(shellContextMenu([activePath], true)),
    });
  }

  /** Context menu of a text field: the webview's own menu is disabled. */
  function textMenuItems(): MenuItem[] {
    const focusTarget = (): HTMLElement | null => {
      const target = textTargetRef.current;
      target?.focus();
      return target;
    };
    return buildTextMenu({
      onCut: () => {
        focusTarget();
        document.execCommand("cut");
      },
      onCopy: () => {
        focusTarget();
        document.execCommand("copy");
      },
      onPaste: () => {
        focusTarget();
        void clipboardRead()
          .then((text) => {
            if (text !== "") {
              document.execCommand("insertText", false, text);
            }
          })
          .catch((err) => showToast(String(err)));
      },
      onSelectAll: () => {
        const target = focusTarget();
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
          target.select();
        } else {
          document.execCommand("selectAll");
        }
      },
    });
  }

  /** Creates a folder in the active directory and selects it. */
  async function createFolder(name: string): Promise<void> {
    const trimmed = name.trim();
    if (trimmed === "" || activePath === "") {
      return;
    }
    try {
      const created = await createDir(activePath, trimmed);
      await useStore.getState().loadDir(activePath);
      useStore.getState().select(created);
    } catch (err) {
      useStore.getState().setError(String(err));
    }
  }

  /** Deletes every selected entry, then refreshes the listing. */
  async function deleteSelection(permanent: boolean): Promise<void> {
    // Read from the store, not the render closure: a context-menu verb may
    // have just selected its row right before calling this.
    const state = useStore.getState();
    const paths = selectSelection(state);
    const pane = selectActivePane(state);
    if (paths.length === 0 || pane === null) {
      return;
    }
    let failure: string | null = null;
    try {
      await useStore.getState().deletePaths([...paths], permanent);
    } catch (err) {
      failure = String(err);
    }
    useStore.getState().invalidateDirSizes([pane.path]);
    await useStore.getState().loadDir(pane.path);
    // loadDir resets `error`, so the delete failure is applied after it.
    if (failure !== null) {
      useStore.getState().setError(failure);
    }
    refreshDrives();
  }

  function cycleTab(delta: number): void {
    if (tabs.length === 0 || activeId === null) {
      return;
    }
    const index = tabs.findIndex((tab) => tab.id === activeId);
    const next = (index + delta + tabs.length) % tabs.length;
    const target = tabs[next];
    if (target !== undefined) {
      activateTab(target.id);
    }
  }

  /** Applies a settings-dialog edit: hotkeys.ini is rewritten (source of
   * truth), the config keymap follows as a backup for migration. */
  function applyKeymap(next: Record<string, string>): void {
    setConfigKeymap(next);
    rememberKeymap(next);
    void saveHotkeys(serializeIni(next)).catch((err) => {
      console.error("hotkeys save failed", err);
    });
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Personalization edit: applied to <html> immediately and persisted. */
  function updatePersonalize(patch: Partial<PersonalizeSettings>): void {
    const next = { ...personalize, ...patch };
    setPersonalize(next);
    applyPersonalize(next);
    rememberPersonalize(settingsToRecord(next));
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  function resetPersonalize(): void {
    setPersonalize(DEFAULT_PERSONALIZE);
    applyPersonalize(DEFAULT_PERSONALIZE);
    rememberPersonalize(settingsToRecord(DEFAULT_PERSONALIZE));
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Column header click: changes the order and remembers it in the config. */
  function changeSort(key: SortKey): void {
    useStore.getState().toggleSort(key);
    rememberSort(useStore.getState().sort);
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Sidebar collapse toggle: folds it to an icon rail and remembers it. */
  function toggleSidebar(): void {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    rememberSidebarCollapsed(next);
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Hidden-files toggle (Ctrl+H, palette, toolbar): flips, relists, saves. */
  function toggleHiddenFiles(): void {
    useStore.getState().toggleHidden();
    rememberShowHidden(useStore.getState().showHidden);
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Toolbar layout toggle: flips the active folder between list and grid. */
  function toggleViewMode(): void {
    if (activePath === "") {
      return;
    }
    const store = useStore.getState();
    const next = viewModeFor(store.folderViews, activePath) === "grid" ? "list" : "grid";
    store.setFolderView(activePath, next);
    rememberFolderViews(store.folderViews);
    persistConfig(() => snapshotConfig(currentThemeName()));
  }

  /** Alt-drag donut: converts the dropped files and confirms in the status bar. */
  function convertDropped(paths: string[], target: string): void {
    void convertEntries(paths, target).then((reply) => {
      if (reply === null) {
        return;
      }
      const label = target.toUpperCase();
      if (reply.converted.length > 0) {
        const failed =
          reply.failed.length > 0 ? ` · ошибок: ${reply.failed.length}` : "";
        showToast(
          `Конвертировано: ${reply.converted.length} → ${label}${failed}`,
        );
      } else if (reply.failed.length > 0) {
        showToast(`Ошибка конвертации: ${reply.failed[0]?.error ?? ""}`);
      }
    });
  }

  const wallpaper = wallpaperOf(personalize);
  const resolvedWallpaper = resolveWallpaper(wallpaper, weLib);
  // Scene wallpapers ship only a tiny preview: when the chosen item is the
  // live desktop wallpaper, use a captured full-resolution frame instead.
  const selectedWeItem =
    personalize.weId === ""
      ? null
      : (weLib.find((item) => item.id === personalize.weId) ?? null);
  const [weFrame, setWeFrame] = useState<string | null>(null);
  useEffect(() => {
    setWeFrame(null);
    if (selectedWeItem === null || selectedWeItem.kind === "video") {
      return;
    }
    let cancelled = false;
    weSceneFrame(selectedWeItem.id)
      .then((frame) => {
        if (!cancelled && frame !== null) {
          setWeFrame(frame);
        }
      })
      .catch((error: unknown) => {
        console.error("fx_we_scene_frame failed", error);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedWeItem?.id, selectedWeItem?.kind]);
  const shownWallpaper =
    weFrame !== null
      ? { path: weFrame, kind: "image" as const, poster: null }
      : resolvedWallpaper;
  // A video wallpaper that failed to load falls back to its preview picture.
  const [videoBroken, setVideoBroken] = useState(false);
  // Natural picture size and window size drive the auto scaling: small
  // images are fitted at their own resolution over a blurred backdrop.
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    setVideoBroken(false);
    setNaturalSize(null);
  }, [shownWallpaper?.path]);
  useEffect(() => {
    const onResize = (): void =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const fitMode =
    shownWallpaper === null
      ? "cover"
      : wallpaperFitMode(
          wallpaper.fit,
          naturalSize,
          viewport,
          shownWallpaper.kind,
        );
  const hasWallpaper = shownWallpaper !== null;
  // The picture itself always stays sharp: blur and acrylic are drawn by the
  // veil layer (lower half on home, the whole window on every other tab).
  const veil = veilFilter(wallpaper.blur, personalize.acrylic);
  const veilTint = `color-mix(in srgb, var(--fx-window-tint, #0b1a1f) ${Math.round(
    acrylicTint(personalize.acrylic) * 100,
  )}%, transparent)`;

  return (
    <>
      <div className="app-backdrop" aria-hidden="true" />
      {shownWallpaper !== null && (
        <div className="app-wallpaper visible" aria-hidden="true">
          {fitMode === "fit" && shownWallpaper.kind === "image" && (
            <img
              className="app-wallpaper__backdrop"
              src={convertFileSrc(shownWallpaper.path)}
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          )}
          {shownWallpaper.kind === "video" && !videoBroken ? (
            <video
              key={shownWallpaper.path}
              className="app-wallpaper__video"
              src={convertFileSrc(shownWallpaper.path)}
              poster={
                shownWallpaper.poster !== null
                  ? convertFileSrc(shownWallpaper.poster)
                  : undefined
              }
              autoPlay
              loop
              muted
              playsInline
              draggable={false}
              onLoadedMetadata={(event) =>
                setNaturalSize({
                  width: event.currentTarget.videoWidth,
                  height: event.currentTarget.videoHeight,
                })
              }
              onError={() => setVideoBroken(true)}
            />
          ) : (
            <img
              className={
                fitMode === "fit"
                  ? "app-wallpaper__img app-wallpaper__img--fit"
                  : "app-wallpaper__img"
              }
              src={convertFileSrc(
                videoBroken && shownWallpaper.poster !== null
                  ? shownWallpaper.poster
                  : shownWallpaper.path,
              )}
              alt=""
              draggable={false}
              onLoad={(event) =>
                setNaturalSize({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
            />
          )}
          <span
            className="app-wallpaper__dim"
            style={{ opacity: wallpaper.dim }}
          />
          {veil !== null && (
            <span
              className={
                isHome
                  ? "app-wallpaper__acrylic app-wallpaper__acrylic--home"
                  : "app-wallpaper__acrylic"
              }
              style={{
                backdropFilter: veil,
                WebkitBackdropFilter: veil,
                background: veilTint,
              }}
            />
          )}
        </div>
      )}
      <div
        className={
          "app" +
          (isHome ? " app--home" : "") +
          (hasWallpaper ? " app--wallpaper" : "")
        }
      >
      <TitleBar onSearch={isHome ? () => setSearchOpen(true) : undefined} />
      <Tabs
        tabs={tabs}
        activeId={activeId}
        onActivate={activateTab}
        onClose={closeTab}
        onNew={() => void openTab("")}
      />
      {error !== null && <div className="error" role="alert">{error}</div>}
      {loading && <div className="loading">Читаю папку…</div>}
      <div className="stage" ref={stageRef}>
      {!isHome && (
        <Toolbar
          path={activePath}
          homePath={homePath}
          editSignal={pathEditSignal}
          showHidden={showHidden}
          onToggleHidden={toggleHiddenFiles}
          onNavigate={(path) => void useStore.getState().loadDir(path)}
          onUp={() => void useStore.getState().goUp()}
          canUp={activePath !== "" && parentOf(activePath) !== null}
          onRefresh={() => void useStore.getState().loadDir(activePath)}
          onSearch={() => setSearchOpen(true)}
          viewMode={activeViewMode}
          onToggleView={toggleViewMode}
          revealKey={toolbarReveal}
        />
      )}
      <div className={!isHome && panes.length > 1 ? "workspace split" : "workspace"}>
        <Sidebar
          drives={drives}
          homePath={homePath}
          activePath={activePath}
          bookmarks={bookmarks}
          isHomeView={isHome}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
          onHome={() => void useStore.getState().loadDir("")}
          onOpen={(path) => void useStore.getState().loadDir(path)}
          onAddBookmark={() => addCurrentBookmark(activePath)}
          onRemoveBookmark={removeCurrentBookmark}
        />
        {isPersonalize ? (
          <PersonalizeView
            settings={personalize}
            weLibrary={weLib}
            onChange={updatePersonalize}
            onReset={resetPersonalize}
          />
        ) : isCleanup ? (
          <CleanupView onFinished={refreshDrives} />
        ) : isHome ? (
          <HomeView
            drives={drives}
            homePath={homePath}
            bookmarks={bookmarks}
            wallpaper={hasWallpaper}
            onOpen={(path) => void useStore.getState().loadDir(path)}
          />
        ) : (
          panes.map((pane, index) => {
            const paneEntries = sortFoldersBySize(
              visibleEntries(pane),
              sort,
              folderSizes,
            );
            return (
            // A pane gains focus with the mouse only; the row click that follows
            // the mousedown then lands in the pane it happened in.
            <div
              key={index}
              className={activeTab?.activePaneIndex === index ? "pane active" : "pane"}
              onMouseDown={() => focusPane(index === 0 ? 0 : 1)}
            >
              <FileList
                entries={paneEntries}
                dirPath={pane.path}
                paneIndex={index === 0 ? 0 : 1}
                selection={pane.selection}
                cursor={pane.cursor}
                active={activeTab?.activePaneIndex === index}
                viewMode={viewModeFor(folderViews, pane.path)}
                filter={pane.filter ?? ""}
                onFilterChange={(next) => {
                  const paneIndex = index === 0 ? 0 : 1;
                  focusPane(paneIndex);
                  useStore.getState().setFilter(next);
                }}
                renamingPath={renamingPath}
                onRenameSubmit={finishRename}
                onRenameCancel={() => setRenamingPath(null)}
                sort={sort}
                onSort={changeSort}
                onActivate={(entry) => void activateEntry(entry)}
                onSelect={select}
                onToggleSelect={toggleSelect}
                onSelectRange={selectRange}
                onSelectPaths={selectPaths}
                onClearSelection={clearSelection}
                onContextMenuEntry={(entry, x, y) => {
                  setMenu({ x, y, target: { kind: "entry", entry } });
                }}
                onContextMenuBackground={(x, y) => {
                  setMenu({ x, y, target: { kind: "background" } });
                }}
              />
            </div>
            );
          })
        )}
        <div
          className={
            previewVisible
              ? previewCollapsed
                ? "preview-dock open collapsed"
                : "preview-dock open"
              : "preview-dock"
          }
          aria-hidden={!previewVisible || previewCollapsed}
        >
          <div
            className="preview-dock__inner"
            onPointerDown={onPreviewPointerDown}
            onPointerMove={onPreviewPointerMove}
            onPointerUp={(event) => endPreviewDrag(event, true)}
            onPointerCancel={(event) => endPreviewDrag(event, false)}
          >
            <PreviewPane
              entry={selectedEntry}
              onMetaContentChange={setHasMetaContent}
            />
            {previewVisible && (
              <button
                type="button"
                className="preview-dock__collapse"
                data-tip="Свернуть превью"
                aria-label="Свернуть превью"
                onClick={() => setPreviewCollapsed(true)}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M6 3.5 10.5 8 6 12.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>
        {previewVisible && (
          <button
            type="button"
            className={
              previewCollapsed ? "preview-drop" : "preview-drop preview-drop--hidden"
            }
            data-tip={previewCollapsed ? "Развернуть превью" : undefined}
            aria-label="Развернуть превью"
            aria-hidden={!previewCollapsed}
            tabIndex={previewCollapsed ? 0 : -1}
            onClick={() => setPreviewCollapsed(false)}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10 3.5 5.5 8 10 12.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>
      </div>
      <div className="statusbar">
        {toast !== null && (
          <span className="toast" role="status" data-tip={toast}>
            {toast}
          </span>
        )}
        <span className="statusbar__count">
          {isPersonalize
            ? "Персонализация"
            : isCleanup
              ? "Очистка мусора"
              : isHome
                ? "Домой — обзор системы"
                : filterActive
                  ? `Показано: ${visibleCount} из ${entries.length}${selection.length > 0 ? ` · выделено: ${selection.length}` : ""}`
                  : `Записей: ${entries.length}${selection.length > 0 ? ` · выделено: ${selection.length}` : ""}`}
        </span>
      </div>
      <OpPanel />
      <TooltipLayer />
      <DragLayer />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {settingsOpen && (
        <SettingsDialog
          keymap={configKeymap}
          onChange={applyKeymap}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <SearchOverlay
        open={searchOpen}
        root={activePath}
        onClose={() => setSearchOpen(false)}
      />
      {dialog?.kind === "delete" && selection.length > 0 && (
        <PromptDialog
          title="Удалить навсегда"
          description={
            selection.length === 1 && selectedEntry !== null
              ? `Не будет отправлено в корзину: ${selectedEntry.name}`
              : `Не будет отправлено в корзину: ${selection.length} объектов`
          }
          confirmLabel="Удалить"
          onConfirm={() => {
            setDialog(null);
            void deleteSelection(true);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "mkdir" && (
        <PromptDialog
          title="Новая папка"
          value="Новая папка"
          confirmLabel="Создать"
          onConfirm={(name) => {
            setDialog(null);
            void createFolder(name);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {menu !== null && (
        <ContextMenu
          key={`${menu.x}:${menu.y}:${menu.target.kind}`}
          x={menu.x}
          y={menu.y}
          items={
            menu.target.kind === "entry"
              ? entryMenuItems(menu.target.entry)
              : menu.target.kind === "background"
                ? backgroundMenuItems()
                : textMenuItems()
          }
          onClose={() => setMenu(null)}
        />
      )}
      {reviewPlugin !== null && (
        <PluginReviewDialog
          plugin={reviewPlugin}
          onAccept={() => {
            const pluginId = reviewPlugin.id;
            setReviewPlugin(null);
            void acceptPlugin(pluginId);
          }}
          onDecline={() => setReviewPlugin(null)}
        />
      )}
      </div>
    </>
  );
}
