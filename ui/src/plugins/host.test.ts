import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn() }));
vi.mock("../commands/registry", () => ({
  register: vi.fn(),
  unregister: vi.fn(),
}));
vi.mock("../config/config", () => ({
  loadAppConfig: vi.fn(),
  rememberAcceptedPlugins: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { register, unregister } from "../commands/registry";
import { selectError, useStore, type Tab } from "../state/store";
import { PLUGIN_RUN_EVENT, type PluginRescanInfo } from "./bridge";
import { applyPluginCommands, rescanPlugins, revokePlugin, setReviewBridge } from "./host";

const invokeMock = vi.mocked(invoke);
const registerMock = vi.mocked(register);
const unregisterMock = vi.mocked(unregister);
const emitMock = vi.mocked(emit);

function setActiveTab(path: string): void {
  const tab: Tab = {
    id: "t1",
    panes: [
      { path, entries: [], selection: [], anchor: null, cursor: null, loading: false, error: null },
    ],
    activePaneIndex: 0,
  };
  useStore.setState({ tabs: [tab], activeId: tab.id });
}

beforeEach(() => {
  invokeMock.mockReset();
  registerMock.mockClear();
  unregisterMock.mockClear();
  emitMock.mockClear();
  useStore.setState({ tabs: [], activeId: null, clipboard: null, activeOp: null });
});

describe("rescanPlugins", () => {
  it("registers accept commands for the plugins that are not accepted", async () => {
    invokeMock.mockResolvedValueOnce([
      {
        id: "example",
        name: "Example",
        version: "0.1.0",
        permissions: ["fs.list"],
        accepted: false,
      },
      {
        id: "known",
        name: "Known",
        version: "0.1.0",
        permissions: [],
        accepted: true,
      },
    ]);

    await rescanPlugins();

    const ids = registerMock.mock.calls.map((call) => call[0].id);
    expect(ids).toContain("plugins.accept.example");
    expect(ids).not.toContain("plugins.accept.known");
    const command = registerMock.mock.calls.find(
      (call) => call[0].id === "plugins.accept.example",
    )?.[0];
    expect(command?.title).toBe("Принять плагин Example");
  });

  it("does not throw and reports the error when the backend fails", async () => {
    setActiveTab("C:\\dir");
    invokeMock.mockRejectedValueOnce("backend down");

    await expect(rescanPlugins()).resolves.toBeUndefined();
    expect(selectError(useStore.getState())).not.toBeNull();
  });

  it("the accept command opens the review dialog instead of accepting", async () => {
    invokeMock.mockResolvedValueOnce([
      {
        id: "example",
        name: "Example",
        version: "0.1.0",
        permissions: ["fs.read"],
        accepted: false,
      },
    ]);
    const opened: PluginRescanInfo[] = [];
    setReviewBridge((plugin) => opened.push(plugin));
    try {
      await rescanPlugins();

      const command = registerMock.mock.calls.find(
        (call) => call[0].id === "plugins.accept.example",
      )?.[0];
      command?.run();

      expect(opened).toEqual([
        {
          id: "example",
          name: "Example",
          version: "0.1.0",
          permissions: ["fs.read"],
          accepted: false,
        },
      ]);
    } finally {
      setReviewBridge(null);
    }
  });
});

describe("revokePlugin", () => {
  it("calls the backend, cleans the palette and re-registers the accept command", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "fx_plugins_revoke") {
        return undefined;
      }
      if (command === "fx_plugins_rescan") {
        return [
          {
            id: "example",
            name: "Example",
            version: "0.1.0",
            permissions: [],
            accepted: false,
          },
        ];
      }
      return { acceptedPlugins: {} };
    });
    applyPluginCommands({
      pluginId: "example",
      name: "Example",
      commands: [{ id: "count-files", title: "Пример" }],
    });
    registerMock.mockClear();

    await revokePlugin("example");

    expect(invokeMock).toHaveBeenCalledWith("fx_plugins_revoke", { pluginId: "example" });
    expect(unregisterMock).toHaveBeenCalledWith("plugin.example.count-files");
    // The plugin is no longer accepted, so its accept command is back.
    const ids = registerMock.mock.calls.map((call) => call[0].id);
    expect(ids).toContain("plugins.accept.example");
    expect(ids).not.toContain("plugin.example.count-files");
  });

  it("registers a revoke command for every accepted plugin on rescan", async () => {
    invokeMock.mockResolvedValueOnce([
      {
        id: "known",
        name: "Known",
        version: "0.1.0",
        permissions: [],
        accepted: true,
      },
    ]);

    await rescanPlugins();

    const command = registerMock.mock.calls.find(
      (call) => call[0].id === "plugins.revoke.known",
    )?.[0];
    expect(command?.title).toBe("Отозвать плагин Known");
  });
});

describe("applyPluginCommands", () => {
  const payload = {
    pluginId: "example",
    name: "Example",
    commands: [{ id: "count-files", title: "Пример: посчитать файлы" }],
  };

  it("registers a namespaced palette command for each plugin command", () => {
    applyPluginCommands(payload);

    expect(registerMock).toHaveBeenCalledExactlyOnceWith({
      id: "plugin.example.count-files",
      title: "Example: Пример: посчитать файлы",
      run: expect.any(Function),
    });
  });

  it("the registered run emits fx://plugin-run with the active pane path", () => {
    setActiveTab("C:\\dir");
    applyPluginCommands(payload);

    const command = registerMock.mock.calls[0]?.[0];
    if (command === undefined) {
      throw new Error("the palette command was never registered");
    }
    command.run();

    expect(emitMock).toHaveBeenCalledExactlyOnceWith(PLUGIN_RUN_EVENT, {
      pluginId: "example",
      commandId: "count-files",
      activePath: "C:\\dir",
    });
  });

  it("a re-applied payload replaces the stale registrations", () => {
    applyPluginCommands(payload);
    applyPluginCommands({
      pluginId: "example",
      name: "Example",
      commands: [{ id: "renamed", title: "Переименована" }],
    });

    expect(unregisterMock).toHaveBeenCalledWith("plugin.example.count-files");
    const ids = registerMock.mock.calls.map((call) => call[0].id);
    expect(ids).toEqual(["plugin.example.count-files", "plugin.example.renamed"]);
  });
});
