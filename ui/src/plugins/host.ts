// App-side plugin host: rescans the plugins folder, turns sandbox events into
// palette commands and forwards results to the status bar toast.
//
// The pure event shapes live in `bridge.ts`; this module is the thin Tauri
// wiring, covered by mocks in `host.test.ts`.

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";

import { register, unregister } from "../commands/registry";
import { loadAppConfig, rememberAcceptedPlugins } from "../config/config";
import { tabPath, useStore } from "../state/store";
import {
  PLUGIN_COMMANDS_EVENT,
  PLUGIN_RUN_EVENT,
  PLUGIN_RESULT_EVENT,
  buildAcceptCommands,
  buildPluginCommands,
  pluginCommandId,
  type PluginCommandsPayload,
  type PluginResultPayload,
  type PluginRescanInfo,
} from "./bridge";

/** Currently registered palette ids per plugin, for clean re-registration. */
const registeredByPlugin = new Map<string, string[]>();

function activePanePath(): string {
  const { tabs, activeId } = useStore.getState();
  const tab = tabs.find((item) => item.id === activeId);
  return tab === undefined ? "" : tabPath(tab);
}

/** Accepts one plugin, then re-reads the config the backend has rewritten. */
async function acceptPlugin(pluginId: string): Promise<void> {
  try {
    await invoke("fx_plugins_accept", { pluginId });
    // The backend wrote acceptedPlugins into config.json; refresh the
    // remembered copy so the next debounced save cannot drop it.
    const config = await loadAppConfig();
    rememberAcceptedPlugins(config.acceptedPlugins);
  } catch (err) {
    useStore.getState().setError(String(err));
  }
  await rescanPlugins();
}

/** Re-registers the palette commands of one plugin-commands payload. */
export function applyPluginCommands(payload: PluginCommandsPayload): void {
  const previous = registeredByPlugin.get(payload.pluginId) ?? [];
  for (const id of previous) {
    unregister(id);
  }

  const ids: string[] = [];
  for (const command of buildPluginCommands([payload])) {
    const paletteId = pluginCommandId(command.pluginId, command.commandId);
    ids.push(paletteId);
    register({
      id: paletteId,
      title: command.title,
      run: () => {
        void emit(PLUGIN_RUN_EVENT, {
          pluginId: command.pluginId,
          commandId: command.commandId,
          activePath: activePanePath(),
        });
      },
    });
  }
  registeredByPlugin.set(payload.pluginId, ids);
}

/** Scans the plugins folder and registers accept commands for new plugins. */
export async function rescanPlugins(): Promise<void> {
  let infos: PluginRescanInfo[];
  try {
    infos = await invoke<PluginRescanInfo[]>("fx_plugins_rescan");
  } catch (err) {
    useStore.getState().setError(String(err));
    return;
  }
  for (const command of buildAcceptCommands(infos)) {
    register({
      id: command.id,
      title: command.title,
      run: () => {
        void acceptPlugin(command.pluginId);
      },
    });
  }
}

/** Registers the "Перечитать плагины" palette command. */
export function registerRescanCommand(): () => void {
  register({
    id: "plugins.rescan",
    title: "Перечитать плагины",
    run: () => {
      void rescanPlugins();
    },
  });
  return () => unregister("plugins.rescan");
}

/** Listens for sandbox replies; returns a disposer. */
export async function startPluginEvents(
  onResult: (text: string) => void,
): Promise<() => void> {
  const disposers: Array<() => void> = [];
  disposers.push(
    await listen<PluginCommandsPayload>(PLUGIN_COMMANDS_EVENT, (event) => {
      applyPluginCommands(event.payload);
    }),
  );
  disposers.push(
    await listen<PluginResultPayload>(PLUGIN_RESULT_EVENT, (event) => {
      onResult(event.payload.result);
    }),
  );
  return () => {
    for (const dispose of disposers) {
      dispose();
    }
  };
}
