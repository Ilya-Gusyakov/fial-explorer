import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo } from "react";

import { FileList } from "./components/FileList";
import { Tabs } from "./components/Tabs";
import { useKeymap } from "./keyboard/useKeymap";
import { useStore } from "./state/store";
import "./app.css";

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

  const activeTab = tabs.find((tab) => tab.id === activeId);

  useEffect(() => {
    void (async () => {
      try {
        const home = await invoke<string>("fx_home_dir");
        await openTab(home);
      } catch (err) {
        useStore.setState({ error: String(err) });
      }
    })();
  }, [openTab]);

  const bindings = useMemo(
    () => ({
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
    }),
    // cycleTab closes over the same deps.
    [activeId, activateEntry, closeTab, entries, goUp, selectNext, selectPrev, selection, tabs],
  );

  useKeymap(bindings);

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
      <FileList
        entries={entries}
        selection={selection}
        onActivate={(entry) => void activateEntry(entry)}
        onSelectionChange={select}
      />
    </div>
  );
}
