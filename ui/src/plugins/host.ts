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
  buildRevokeCommands,
  dropPluginCommands,
  pluginCommandId,
  type PluginCommandRef,
  type PluginCommandsPayload,
  type PluginResultPayload,
  type PluginRescanInfo,
} from "./bridge";

/** Palette commands registered from plugin-commands payloads, keyed by plugin
 * for clean re-registration and revoke. */
const registeredCommands: PluginCommandRef[] = [];

/** Unregisters the palette ids of the given plugin commands. */
function unregisterPaletteIds(commands: PluginCommandRef[]): void {
  for (const command of commands) {
    unregister(pluginCommandId(command.pluginId, command.commandId));
  }
}

/** Facts of the plugins the last rescan saw, keyed by id; the review dialog
 * reads them when an accept command fires. */
const pluginInfos = new Map<string, PluginRescanInfo>();

/** App-side opener of the permission review dialog; null until App mounts. */
type ReviewBridge = ((plugin: PluginRescanInfo) => void) | null;
let reviewBridge: ReviewBridge = null;

export function setReviewBridge(bridge: ReviewBridge): void {
  reviewBridge = bridge;
}

function activePanePath(): string {
  const { tabs, activeId } = useStore.getState();
  const tab = tabs.find((item) => item.id === activeId);
  return tab === undefined ? "" : tabPath(tab);
}

/** Re-reads the config after the backend rewrote it (accept or revoke). */
async function refreshAcceptedConfig(): Promise<void> {
  const config = await loadAppConfig();
  rememberAcceptedPlugins(config.acceptedPlugins);
}

/** Accepts one plugin, then re-reads the config the backend has rewritten. */
export async function acceptPlugin(pluginId: string): Promise<void> {
  try {
    await invoke("fx_plugins_accept", { pluginId });
    refreshAcceptedConfig().catch(() => {});
  } catch (err) {
    useStore.getState().setError(String(err));
  }
  await rescanPlugins();
}

/**
 * Revokes one accepted plugin: the backend drops the config record and sends
 * fx://plugin-unload into the sandbox, the palette loses the plugin's
 * commands and the accept command is offered again.
 */
export async function revokePlugin(pluginId: string): Promise<void> {
  try {
    await invoke("fx_plugins_revoke", { pluginId });
    refreshAcceptedConfig().catch(() => {});
  } catch (err) {
    useStore.getState().setError(String(err));
  }
  revokePluginCommands(pluginId);
  await rescanPlugins();
}

/** Re-registers the palette commands of one plugin-commands payload. */
export function applyPluginCommands(payload: PluginCommandsPayload): void {
  // The plugin's stale entries leave the list and the palette; the fresh
  // registration replaces them.
  const kept = dropPluginCommands(registeredCommands, payload.pluginId);
  unregisterPaletteIds(
    registeredCommands.filter((command) => command.pluginId === payload.pluginId),
  );

  const fresh = buildPluginCommands([payload]);
  for (const command of fresh) {
    register({
      id: pluginCommandId(command.pluginId, command.commandId),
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
  registeredCommands.length = 0;
  registeredCommands.push(...kept, ...fresh);
}

/** Removes every palette command of one plugin (a revoked plugin). */
export function revokePluginCommands(pluginId: string): void {
  unregisterPaletteIds(
    registeredCommands.filter((command) => command.pluginId === pluginId),
  );
  const kept = dropPluginCommands(registeredCommands, pluginId);
  registeredCommands.length = 0;
  registeredCommands.push(...kept);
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
  pluginInfos.clear();
  for (const info of infos) {
    pluginInfos.set(info.id, info);
  }
  for (const command of buildAcceptCommands(infos)) {
    register({
      id: command.id,
      title: command.title,
      run: () => {
        // The palette command only opens the review dialog; the config is
        // written when the user confirms there.
        const info = pluginInfos.get(command.pluginId);
        if (info !== undefined) {
          reviewBridge?.(info);
        }
      },
    });
  }
  for (const command of buildRevokeCommands(infos)) {
    register({
      id: command.id,
      title: command.title,
      run: () => {
        void revokePlugin(command.pluginId);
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
