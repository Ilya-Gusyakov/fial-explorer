// Pure bridge between the plugin sandbox events and the command palette.
//
// The backend pushes one fx://plugin-load per accepted plugin into the hidden
// sandbox webview; the sandbox answers with fx://plugin-commands once the
// plugin script registered its commands and with fx://plugin-result when a
// command finishes. Everything here is a pure function so it is unit-testable;
// the Tauri wiring lives in `host.ts`.

/** Host -> sandbox: execute the code of one accepted plugin. */
export const PLUGIN_LOAD_EVENT = "fx://plugin-load";

/** Host -> sandbox: run one registered command of one plugin. */
export const PLUGIN_RUN_EVENT = "fx://plugin-run";

/** Sandbox -> host: the commands a plugin registered at load time. */
export const PLUGIN_COMMANDS_EVENT = "fx://plugin-commands";

/** Sandbox -> host: the string result of a finished command. */
export const PLUGIN_RESULT_EVENT = "fx://plugin-result";

/** Host -> sandbox: drop one plugin's code and registered commands. */
export const PLUGIN_UNLOAD_EVENT = "fx://plugin-unload";

/** Host -> sandbox payload of fx://plugin-unload; `id` matches the plugin-load
 * payload's plugin id. */
export interface PluginUnloadPayload {
  id: string;
}

/** Manifest facts the sandbox receives with each plugin-load payload. */
export interface PluginManifestInfo {
  id: string;
  name: string;
  version: string;
  entry: string;
  permissions: string[];
}

/** Sandbox -> host payload of fx://plugin-commands. */
export interface PluginCommandsPayload {
  pluginId: string;
  name: string;
  commands: Array<{ id: string; title: string }>;
}

/** Host -> sandbox payload of fx://plugin-run. */
export interface PluginRunPayload {
  pluginId: string;
  commandId: string;
  activePath: string;
}

/** Sandbox -> host payload of fx://plugin-result. */
export interface PluginResultPayload {
  pluginId: string;
  commandId: string;
  result: string;
}

/** One row of the fx_plugins_rescan reply. */
export interface PluginRescanInfo {
  id: string;
  name: string;
  version: string;
  permissions: string[];
  accepted: boolean;
}

/** One plugin command as it appears in the palette. */
export interface PluginCommandRef {
  pluginId: string;
  commandId: string;
  title: string;
}

/**
 * Flattens plugin-commands payloads into palette entries: the title is
 * `<pluginName>: <commandTitle>` and duplicates collapse by plugin+command
 * id with the latest registration winning (a rescan re-registers everything).
 */
export function buildPluginCommands(
  events: PluginCommandsPayload[],
): PluginCommandRef[] {
  const byKey = new Map<string, PluginCommandRef>();
  for (const event of events) {
    for (const command of event.commands) {
      byKey.set(`${event.pluginId}\n${command.id}`, {
        pluginId: event.pluginId,
        commandId: command.id,
        title: `${event.name}: ${command.title}`,
      });
    }
  }
  return [...byKey.values()];
}

/** Palette id of a plugin command; namespaced to stay off the built-ins. */
export function pluginCommandId(pluginId: string, commandId: string): string {
  return `plugin.${pluginId}.${commandId}`;
}

/** Palette command id that accepts one plugin. */
export function acceptCommandId(pluginId: string): string {
  return `plugins.accept.${pluginId}`;
}

/** Accept command as it lands in the registry. */
export interface AcceptCommandRef {
  id: string;
  pluginId: string;
  title: string;
}

/** Palette entries for accepting plugins that are not accepted yet. */
export function buildAcceptCommands(
  plugins: PluginRescanInfo[],
): AcceptCommandRef[] {
  return plugins
    .filter((plugin) => !plugin.accepted)
    .map((plugin) => ({
      id: acceptCommandId(plugin.id),
      pluginId: plugin.id,
      title: `Принять плагин ${plugin.name}`,
    }));
}

/** Palette command id that revokes one accepted plugin. */
export function revokeCommandId(pluginId: string): string {
  return `plugins.revoke.${pluginId}`;
}

/** Revoke command as it lands in the registry. */
export interface RevokeCommandRef {
  id: string;
  pluginId: string;
  title: string;
}

/** Palette entries for revoking plugins that are accepted. */
export function buildRevokeCommands(
  plugins: PluginRescanInfo[],
): RevokeCommandRef[] {
  return plugins
    .filter((plugin) => plugin.accepted)
    .map((plugin) => ({
      id: revokeCommandId(plugin.id),
      pluginId: plugin.id,
      title: `Отозвать плагин ${plugin.name}`,
    }));
}

/** Palette entries without the commands of one plugin (a revoke unregisters
 * everything it registered). */
export function dropPluginCommands(
  commands: PluginCommandRef[],
  pluginId: string,
): PluginCommandRef[] {
  return commands.filter((command) => command.pluginId !== pluginId);
}

/** Russian labels of the manifest permissions for the review dialog. */
const PERMISSION_LABELS: Record<string, string> = {
  "fs.read": "чтение файлов",
  "fs.list": "листинг папок",
  "ui.command": "свои команды в палитре",
};

/** Human-readable permission names for the review dialog; unknown names are
 * shown as-is instead of hiding a permission the user must judge. */
export function humanizePermissions(permissions: string[]): string[] {
  return permissions.map(
    (permission) => PERMISSION_LABELS[permission] ?? permission,
  );
}
