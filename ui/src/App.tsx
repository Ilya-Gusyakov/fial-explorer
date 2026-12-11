import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";

import { applyThemeByName, currentThemeName, run } from "./commands/registry";
import { CommandPalette } from "./commands/CommandPalette";
import { loadAppConfig, persistConfig, rememberKeymap } from "./config/config";
import { FileList } from "./components/FileList";
import { PreviewPane } from "./components/PreviewPane";
import { Tabs } from "./components/Tabs";
import { useKeymap } from "./keyboard/useKeymap";
import { useStore } from "./state/store";
import "./app.css";

/** Chords for registry commands; the config keymap overrides these. */
const DEFAULT_COMMAND_KEYMAP: Record<string, string> = {
  "theme.toggle": "Ctrl+Shift+T",
};

const COMMAND_RUNNERS: Record<string, () => void> = {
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

export default function App() {
  const tabs = useStore((state) => state.tabs);
  const activeId = useStore((state) => state.activeId);
  const entries = useStore((state) => state.entries);
  const selection = useStore((state) => state.selection);
  const loading = useStore((state) => state.loading);
  const error = useStore((state) => state.error);
  const openTab = useStore((state) => state.openTab);
  const closeTab = useStore((state) => state.closeTab);
  const activateTab = useStore((state) => state.activateTab);
  const activateEntry = useStore((state) => state.activateEntry);
  const goUp = useStore((state) => state.goUp);
  const select = useStore((state) => state.select);
  const selectNext = useStore((state) => state.selectNext);
  const selectPrev = useStore((state) => state.selectPrev);

  const [configKeymap, setConfigKeymap] = useState<Record<string, string>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);

  const activeTab = tabs.find((tab) => tab.id === activeId);
  const selectedEntry = entries.find((entry) => entry.path === selection) ?? null;

  useEffect(() => {
    void (async () => {
      const config = await loadAppConfig();
      rememberKeymap(config.keymap);
      if (!applyThemeByName(config.theme)) {
        // Unknown name in the config: silently stay on the default theme.
        applyThemeByName("midnight");
      }
      setConfigKeymap(config.keymap);

      for (const path of config.tabs) {
        await openTab(path);
      }

      const state = useStore.getState();
      if (state.tabs.length === 0) {
        // Fresh config without tabs: fall back to the home folder.
        try {
          const home = await invoke<string>("fx_home_dir");
          await openTab(home);
        } catch (err) {
          useStore.setState({ error: String(err) });
        }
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
    })();
  }, [openTab, activateTab]);

  // Tab changes land in the persisted config (debounced, see persistConfig).
  useEffect(() => {
    return useStore.subscribe((state, prevState) => {
      if (state.tabs !== prevState.tabs || state.activeId !== prevState.activeId) {
        persistConfig(() => snapshot());
      }
    });

    function snapshot() {
      return {
        version: 1 as const,
        theme: currentThemeName(),
        tabs: useStore.getState().tabs.map((tab) => tab.path),
        activeTabIndex: Math.max(
          0,
          useStore
            .getState()
            .tabs.findIndex((tab) => tab.id === useStore.getState().activeId),
        ),
      };
    }
  }, []);

  const bindings = useMemo(() => {
    const result: Record<string, () => void> = {
      ArrowDown: () => selectNext(),
      ArrowUp: () => selectPrev(),
      Enter: () => {
        const selected = entries.find((entry) => entry.path === selection);
        if (selected !== undefined) {
          void activateEntry(selected);
        }
      },
      Backspace: () => void goUp(),
      "Ctrl+W": () => {
        if (activeId !== null) {
          closeTab(activeId);
        }
      },
      "Ctrl+Tab": () => cycleTab(+1),
      "Ctrl+Shift+Tab": () => cycleTab(-1),
      "Ctrl+K": () => setPaletteOpen(true),
    };

    for (const [commandId, chord] of Object.entries({
      ...DEFAULT_COMMAND_KEYMAP,
      ...configKeymap,
    })) {
      const runner = COMMAND_RUNNERS[commandId];
      if (runner !== undefined) {
        result[chord] = runner;
      }
    }
    return result;
    // cycleTab closes over the same deps.
  }, [activeId, activateEntry, closeTab, configKeymap, entries, goUp, selectNext, selectPrev, selection, tabs]);

  // While the palette is open, the input owns the keyboard; global chords
  // (Enter, arrows) must not double-fire behind it.
  useKeymap(paletteOpen ? { Escape: () => setPaletteOpen(false) } : bindings);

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

  return (
    <div className="app">
      <div className="pathbar" title={activeTab?.path}>
        {activeTab?.path ?? "—"}
      </div>
      <Tabs tabs={tabs} activeId={activeId} onActivate={activateTab} onClose={closeTab} />
      {error !== null && <div className="error" role="alert">{error}</div>}
      {loading && <div className="loading">Читаю папку…</div>}
      <div className="workspace">
        <FileList
          entries={entries}
          selection={selection}
          onActivate={(entry) => void activateEntry(entry)}
          onSelectionChange={select}
        />
        <PreviewPane entry={selectedEntry} />
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
