// Sandbox runtime: executes one plugin per fx://plugin-load, reports the
// registered commands with fx://plugin-commands and command results with
// fx://plugin-result. This window is hidden and has no UI; the only world a
// plugin sees is the `fx` object built here — every capability call goes
// through `fx_plugin_api` on the host, which enforces the manifest permissions.
import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import {
  PLUGIN_COMMANDS_EVENT,
  PLUGIN_LOAD_EVENT,
  PLUGIN_RESULT_EVENT,
  PLUGIN_RUN_EVENT,
  PLUGIN_UNLOAD_EVENT,
  type PluginCommandsPayload,
  type PluginManifestInfo,
  type PluginResultPayload,
  type PluginRunPayload,
  type PluginUnloadPayload,
} from "./bridge";

interface LoadPayload {
  id: string;
  manifest: PluginManifestInfo;
  entryCode: string;
}

type CommandHandler = (activePath: string) => Promise<string> | string;

/** Registered command handlers, keyed by `pluginId\0commandId`. */
const handlers = new Map<string, CommandHandler>();

function handlerKey(pluginId: string, commandId: string): string {
  return `${pluginId}\n${commandId}`;
}

async function callApi(
  pluginId: string,
  api: string,
  args: Record<string, unknown>,
): Promise<string> {
  return invoke<string>("fx_plugin_api", {
    pluginId,
    api,
    argsJson: JSON.stringify(args),
  });
}

async function loadPlugin(payload: LoadPayload): Promise<void> {
  const { id, manifest, entryCode } = payload;
  const commands: Array<{ id: string; title: string }> = [];
  const allowed = (permission: string): boolean =>
    manifest.permissions.includes(permission);

  const fx = {
    /** Text of a file, permission fs.read. */
    async read(path: string): Promise<string> {
      if (!allowed("fs.read")) {
        throw new Error("fs.read is not permitted for this plugin");
      }
      const reply = JSON.parse(
        await callApi(id, "fs.read", { path }),
      ) as { text: string };
      return reply.text;
    },
    /** Directory listing, permission fs.list. */
    async list(path: string): Promise<unknown> {
      if (!allowed("fs.list")) {
        throw new Error("fs.list is not permitted for this plugin");
      }
      return JSON.parse(await callApi(id, "fs.list", { path }));
    },
    /** Registers a palette command, permission ui.command. */
    registerCommand(command: {
      id: string;
      title: string;
      run: CommandHandler;
    }): void {
      if (!allowed("ui.command")) {
        throw new Error("ui.command is not permitted for this plugin");
      }
      handlers.set(handlerKey(id, command.id), command.run);
      commands.push({ id: command.id, title: command.title });
    },
  };

  try {
    new Function("fx", entryCode)(fx);
  } catch (err) {
    console.error(`plugin ${id} failed to load: ${String(err)}`);
  }

  const reply: PluginCommandsPayload = {
    pluginId: id,
    name: manifest.name,
    commands,
  };
  void emit(PLUGIN_COMMANDS_EVENT, reply);
}

void getCurrentWebviewWindow().listen<LoadPayload>(PLUGIN_LOAD_EVENT, (event) => {
  void loadPlugin(event.payload);
});

/** Forgets one plugin's registered handlers after fx://plugin-unload; a
 * revoked plugin must not stay callable from the sandbox. */
function dropPluginHandlers(pluginId: string): void {
  for (const key of handlers.keys()) {
    if (key.startsWith(`${pluginId}\n`)) {
      handlers.delete(key);
    }
  }
}

void getCurrentWebviewWindow().listen<PluginUnloadPayload>(PLUGIN_UNLOAD_EVENT, (event) => {
  dropPluginHandlers(event.payload.id);
});

void getCurrentWebviewWindow().listen<PluginRunPayload>(PLUGIN_RUN_EVENT, (event) => {
  const { pluginId, commandId, activePath } = event.payload;
  const handler = handlers.get(handlerKey(pluginId, commandId));
  if (handler === undefined) {
    return;
  }
  void (async () => {
    const reply: PluginResultPayload = {
      pluginId,
      commandId,
      result: "",
    };
    try {
      reply.result = String(await handler(activePath));
    } catch (err) {
      reply.result = `Ошибка: ${String(err)}`;
    }
    void emit(PLUGIN_RESULT_EVENT, reply);
  })();
});
