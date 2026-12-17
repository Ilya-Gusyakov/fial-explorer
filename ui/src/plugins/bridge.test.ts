import { describe, expect, it } from "vitest";

import {
  PLUGIN_COMMANDS_EVENT,
  PLUGIN_LOAD_EVENT,
  PLUGIN_RESULT_EVENT,
  PLUGIN_RUN_EVENT,
  acceptCommandId,
  buildAcceptCommands,
  buildPluginCommands,
  humanizePermissions,
  pluginCommandId,
  type PluginCommandsPayload,
} from "./bridge";

describe("event names", () => {
  it("keeps the contract event names stable", () => {
    expect(PLUGIN_LOAD_EVENT).toBe("fx://plugin-load");
    expect(PLUGIN_RUN_EVENT).toBe("fx://plugin-run");
    expect(PLUGIN_COMMANDS_EVENT).toBe("fx://plugin-commands");
    expect(PLUGIN_RESULT_EVENT).toBe("fx://plugin-result");
  });
});

describe("buildPluginCommands", () => {
  it("composes the palette title from the plugin name", () => {
    const payload: PluginCommandsPayload = {
      pluginId: "example",
      name: "Example",
      commands: [{ id: "count-files", title: "Пример: посчитать файлы" }],
    };

    expect(buildPluginCommands([payload])).toEqual([
      {
        pluginId: "example",
        commandId: "count-files",
        title: "Example: Пример: посчитать файлы",
      },
    ]);
  });

  it("deduplicates by plugin and command id, the latest registration wins", () => {
    const first: PluginCommandsPayload = {
      pluginId: "example",
      name: "Example",
      commands: [{ id: "count-files", title: "Старое название" }],
    };
    const second: PluginCommandsPayload = {
      pluginId: "example",
      name: "Example",
      commands: [{ id: "count-files", title: "Новое название" }],
    };

    expect(buildPluginCommands([first, second])).toEqual([
      {
        pluginId: "example",
        commandId: "count-files",
        title: "Example: Новое название",
      },
    ]);
  });

  it("keeps the same command id from different plugins apart", () => {
    const first: PluginCommandsPayload = {
      pluginId: "alpha",
      name: "Alpha",
      commands: [{ id: "run", title: "Запуск" }],
    };
    const second: PluginCommandsPayload = {
      pluginId: "beta",
      name: "Beta",
      commands: [{ id: "run", title: "Запуск" }],
    };

    const commands = buildPluginCommands([first, second]);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toEqual({
      pluginId: "alpha",
      commandId: "run",
      title: "Alpha: Запуск",
    });
    expect(commands[1]).toEqual({
      pluginId: "beta",
      commandId: "run",
      title: "Beta: Запуск",
    });
  });
});

describe("palette ids", () => {
  it("namespaces plugin and accept commands", () => {
    expect(pluginCommandId("example", "count-files")).toBe(
      "plugin.example.count-files",
    );
    expect(acceptCommandId("example")).toBe("plugins.accept.example");
  });
});

describe("buildAcceptCommands", () => {
  it("generates commands only for plugins that are not accepted yet", () => {
    expect(
      buildAcceptCommands([
        {
          id: "example",
          name: "Example",
          version: "0.1.0",
          permissions: [],
          accepted: false,
        },
        {
          id: "known",
          name: "Known",
          version: "0.1.0",
          permissions: [],
          accepted: true,
        },
      ]),
    ).toEqual([
      {
        id: "plugins.accept.example",
        pluginId: "example",
        title: "Принять плагин Example",
      },
    ]);
  });
});

describe("humanizePermissions", () => {
  it("renders the three known permissions in Russian, in order", () => {
    expect(humanizePermissions(["fs.read", "fs.list", "ui.command"])).toEqual([
      "чтение файлов",
      "листинг папок",
      "свои команды в палитре",
    ]);
  });

  it("passes unknown permission names through untranslated", () => {
    expect(humanizePermissions(["future.thing"])).toEqual(["future.thing"]);
  });

  it("keeps the empty list empty", () => {
    expect(humanizePermissions([])).toEqual([]);
  });
});
