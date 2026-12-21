// Thin typed client over the Rust core commands.
//
// The shapes mirror `fx-core` exactly: the core serialises camelCase fields and
// lowercase enum tags, and the Tauri commands take camelCase arguments (see the
// `rename_all = "camelCase"` attributes on the Rust side).
import { invoke } from "@tauri-apps/api/core";

import type { CleanupCategory, CleanupResult } from "../cleanup/cleanup";

/** Progress event of the running cleanup (payload: `CleanupProgress`). */
export const CLEANUP_PROGRESS_EVENT = "fx://cleanup-progress";

export type FileKind = "dir" | "file" | "symlink";
export type SortKey = "name" | "size" | "modified";

export interface Entry {
  name: string;
  path: string;
  kind: FileKind;
  size: number;
  modifiedMs: number | null;
  hidden: boolean;
}

/** One drive root; `null` sizes mean the volume is not ready to report them. */
export type DriveKind = "drive" | "wsl";

export interface Drive {
  label: string;
  path: string;
  freeBytes: number | null;
  totalBytes: number | null;
  kind: DriveKind;
}

export interface ListOptions {
  showHidden: boolean;
  dirsFirst: boolean;
  sort: SortKey;
  descending: boolean;
}

export interface SearchOptions {
  maxResults: number;
  caseSensitive: boolean;
  includeHidden: boolean;
}

export interface FuzzyOptions {
  maxResults: number;
  includeHidden: boolean;
}

/** Reply of the fuzzy search: results only once the background index build is done. */
export interface FuzzySearchReply {
  entries: Entry[];
  ready: boolean;
}

export const DEFAULT_LIST_OPTIONS: ListOptions = {
  showHidden: false,
  dirsFirst: true,
  sort: "name",
  descending: false,
};

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  maxResults: 500,
  caseSensitive: false,
  includeHidden: false,
};

export const DEFAULT_FUZZY_OPTIONS: FuzzyOptions = {
  maxResults: 100,
  includeHidden: false,
};

/** Progress tick of a running copy/move; the payload carries `opId`. */
export const OP_PROGRESS_EVENT = "fx://op-progress";

/** Terminal failure; the payload carries `opId` and the serialized `FsError`. */
export const OP_ERROR_EVENT = "fx://op-error";

/** Terminal success or user cancellation: `{ opId, status: "done" | "cancelled" }`. */
export const OP_DONE_EVENT = "fx://op-done";

export function listDir(
  path: string,
  options: Partial<ListOptions> = {},
): Promise<Entry[]> {
  return invoke<Entry[]>("fx_list_dir", {
    path,
    options: { ...DEFAULT_LIST_OPTIONS, ...options },
  });
}

export function listDrives(): Promise<Drive[]> {
  return invoke<Drive[]>("fx_list_drives", {});
}

/** Folder to open (and optional file to select) from a command-line argument. */
export interface StartupTarget {
  dir: string;
  select: string | null;
}

export function startupArgs(): Promise<StartupTarget[]> {
  return invoke<StartupTarget[]>("fx_startup_args", {});
}

/** Shows the native Windows shell context menu for `paths` at the cursor
 * (several items get a multi-selection shell menu); `background` picks the
 * folder's empty-area menu instead of the item menu. */
export function shellContextMenu(paths: string[], background = false): Promise<void> {
  return invoke<void>("fx_context_menu", { paths, background });
}

/** Opens the standard Windows Properties dialog for `path`. */
export function showProperties(path: string): Promise<void> {
  return invoke<void>("fx_properties", { path });
}

/** Opens Explorer with `path` selected. */
export function revealPath(path: string): Promise<void> {
  return invoke<void>("fx_reveal_path", { path });
}

/** Opens `folder` in a separate explorer window (new process; a normal second
 * launch would just focus the running window). */
export function openNewWindow(folder: string | null): Promise<void> {
  return invoke<void>("fx_open_new_window", { folder });
}

/** Reads Unicode text from the Windows clipboard. */
export function clipboardRead(): Promise<string> {
  return invoke<string>("fx_clipboard_read");
}

/** Writes Unicode text to the Windows clipboard. */
export function clipboardWrite(text: string): Promise<void> {
  return invoke<void>("fx_clipboard_write", { text });
}

/** System image picker for the home wallpaper; null when cancelled. */
export function pickImage(): Promise<string | null> {
  return invoke<string | null>("fx_pick_image");
}

/** Installed Wallpaper Engine workshop item. */
export interface WeWallpaper {
  id: string;
  title: string;
  /** Lowercase `video`, `scene` or `web`. */
  kind: string;
  /** Playable video file for video wallpapers. */
  video: string | null;
  /** Preview picture shipped with the item. */
  preview: string | null;
}

/** Wallpaper Engine wallpapers installed in the Steam libraries. */
export function weLibrary(): Promise<WeWallpaper[]> {
  return invoke<WeWallpaper[]>("fx_we_library");
}

/**
 * Full-resolution still of the active Wallpaper Engine scene (captured from
 * the desktop render and cached); null when that item is not the live
 * desktop wallpaper right now.
 */
export function weSceneFrame(id: string): Promise<string | null> {
  return invoke<string | null>("fx_we_scene_frame", { id });
}

/** File paths on the system clipboard (`CF_HDROP`), e.g. copied in Explorer. */
export function clipboardFiles(): Promise<string[]> {
  return invoke<string[]>("fx_clipboard_files");
}

/** Puts file paths on the system clipboard as `CF_HDROP` (copy or cut). */
export function clipboardWriteFiles(paths: string[], cut: boolean): Promise<void> {
  return invoke<void>("fx_clipboard_write_files", { paths, cut });
}

export interface ExplorerIntegrationStatus {
  installed: boolean;
  exe: string | null;
}

export function explorerStatus(): Promise<ExplorerIntegrationStatus> {
  return invoke<ExplorerIntegrationStatus>("fx_explorer_status", {});
}

export function explorerIntegrate(): Promise<void> {
  return invoke<void>("fx_explorer_integrate", {});
}

export function explorerRemove(): Promise<void> {
  return invoke<void>("fx_explorer_remove", {});
}

export function searchDir(
  root: string,
  query: string,
  options: Partial<SearchOptions> = {},
): Promise<Entry[]> {
  return invoke<Entry[]>("fx_search", {
    root,
    query,
    options: { ...DEFAULT_SEARCH_OPTIONS, ...options },
  });
}

/**
 * Fuzzy (fzf-style) name search. The backend builds the index on a background
 * thread: until it is done the reply is `{ entries: [], ready: false }` and the
 * caller should ask again shortly.
 */
export function fuzzySearch(
  root: string,
  query: string,
  options: Partial<FuzzyOptions> = {},
): Promise<FuzzySearchReply> {
  return invoke<FuzzySearchReply>("fx_fuzzy_search", {
    root,
    query,
    options: { ...DEFAULT_FUZZY_OPTIONS, ...options },
  });
}

/** Returns the full path of the renamed item. */
export function renamePath(src: string, newName: string): Promise<string> {
  return invoke<string>("fx_rename", { src, newName });
}

/** Returns the full path of the created directory. */
export function createDir(parent: string, name: string): Promise<string> {
  return invoke<string>("fx_create_dir", { parent, name });
}

export function deletePath(path: string, permanent: boolean): Promise<void> {
  return invoke<void>("fx_delete", { path, permanent });
}

/** Launches `path` with the system default handler (open file from the list). */
export function openEntry(path: string): Promise<void> {
  return invoke<void>("fx_open_path", { path });
}

/** Copy/move return as soon as the worker thread starts; progress arrives as events. */
export function copyPath(
  src: string,
  dst: string,
  opId: number,
): Promise<void> {
  return invoke<void>("fx_copy", { src, dst, opId });
}

export function movePath(
  src: string,
  dst: string,
  opId: number,
): Promise<void> {
  return invoke<void>("fx_move", { src, dst, opId });
}

export function cancelOp(opId: number): Promise<void> {
  return invoke<void>("fx_cancel_op", { opId });
}

/** A Windows known folder shown on the home dashboard. */
export interface UserDir {
  id: string;
  path: string;
}

export function userDirs(): Promise<UserDir[]> {
  return invoke<UserDir[]>("fx_user_dirs");
}

/** Raw config JSON; `"{}"` when nothing has been saved yet. */
export function loadConfig(): Promise<string> {
  return invoke<string>("fx_load_config");
}

/** Shell icons of the associated applications, PNG data URLs keyed by path. */
export function fileIcons(paths: string[]): Promise<Record<string, string | null>> {
  return invoke<Record<string, string | null>>("fx_file_icons", { paths });
}

/** One snapshot of CPU / RAM / GPU load for the home dashboard. */
export interface SysMetrics {
  cpuPercent: number;
  memTotalBytes: number;
  memUsedBytes: number;
  memPercent: number;
  gpuPercent: number | null;
}

export function sysMetrics(): Promise<SysMetrics> {
  return invoke<SysMetrics>("fx_sys_metrics");
}

/** Raw hotkeys.ini text; `""` when the file does not exist yet. */
export function loadHotkeys(): Promise<string> {
  return invoke<string>("fx_load_hotkeys");
}

export function saveHotkeys(text: string): Promise<void> {
  return invoke<void>("fx_save_hotkeys", { text });
}

/** Absolute path of hotkeys.ini, for the settings dialog hint. */
export function hotkeysPath(): Promise<string> {
  return invoke<string>("fx_hotkeys_path");
}

/**
 * Preview text for a path. The backend only reads regular files up to 256 KiB
 * and decodes bytes lossy, so binary content never throws on the JS side.
 */
export function readPreview(path: string): Promise<string> {
  return invoke<string>("fx_read_preview", { path });
}

/** Target formats every dragged file can be converted to (donut slices). */
export function convertTargets(paths: string[]): Promise<string[]> {
  return invoke<string[]>("fx_convert_targets", { paths });
}

/** One file the converter could not handle; the rest of the batch still runs. */
export interface ConvertFailure {
  path: string;
  error: string;
}

/** Result of converting a batch: new file paths and per-file failures. */
export interface ConvertReply {
  converted: string[];
  failed: ConvertFailure[];
}

/** Converts `paths` into `target` into new files next to their sources. */
export function convertFiles(
  paths: string[],
  target: string,
): Promise<ConvertReply> {
  return invoke<ConvertReply>("fx_convert", { paths, target });
}

export function saveConfig(json: string): Promise<void> {
  return invoke<void>("fx_save_config", { json });
}

/** Per-entry metadata kept in the fx-meta SQLite store. */
export interface EntryMeta {
  note: string | null;
  color: string | null;
  tags: string[];
}

export function getEntryMeta(path: string): Promise<EntryMeta> {
  return invoke<EntryMeta>("fx_meta_get", { path });
}

/** Bulk read for the visible listing: a dictionary keyed by path. */
export function getEntryMetaBulk(
  paths: string[],
): Promise<Record<string, EntryMeta>> {
  return invoke<Record<string, EntryMeta>>("fx_meta_get_many", { paths });
}

/** An empty note is stored as no note at all (the backend keeps `None`). */
export function setNote(path: string, note: string): Promise<void> {
  return invoke<void>("fx_meta_set_note", {
    path,
    note: note === "" ? null : note,
  });
}

export function setColor(path: string, color: string | null): Promise<void> {
  return invoke<void>("fx_meta_set_color", { path, color });
}

export function addTag(path: string, tag: string): Promise<void> {
  return invoke<void>("fx_meta_add_tag", { path, tag });
}

export function removeTag(path: string, tag: string): Promise<void> {
  return invoke<void>("fx_meta_remove_tag", { path, tag });
}

/** What matched a meta search: a note hit or a tag hit with its value. */
export type MetaHitKind = { kind: "note" } | { kind: "tag"; tag: string };

/** One meta search result; `path` is the normalized storage key. */
export interface MetaHit {
  path: string;
  kind: MetaHitKind;
}

/** Substring search over notes and tags; the backend sorts hits by path. */
export function metaSearch(query: string, maxResults: number): Promise<MetaHit[]> {
  return invoke<MetaHit[]>("fx_meta_search", { query, maxResults });
}

/** Options of the in-file content search (`fx_search_content`). */
export interface ContentSearchOptions {
  maxResults: number;
  maxFileBytes: number;
  maxFiles: number;
  caseSensitive: boolean;
  includeHidden: boolean;
  extensions: string[];
}

/** One matching line inside a file: `line` is 1-based and `snippet` the text. */
export interface ContentHit {
  name: string;
  path: string;
  kind: string;
  size: number;
  modifiedMs: number | null;
  line: number;
  snippet: string;
}

export const DEFAULT_CONTENT_SEARCH_OPTIONS: ContentSearchOptions = {
  maxResults: 100,
  maxFileBytes: 524288,
  maxFiles: 5000,
  caseSensitive: false,
  includeHidden: false,
  extensions: [],
};

/** Substring search inside file contents under `root`. */
export function searchContent(
  root: string,
  query: string,
  options: Partial<ContentSearchOptions> = {},
): Promise<ContentHit[]> {
  return invoke<ContentHit[]>("fx_search_content", {
    root,
    query,
    options: { ...DEFAULT_CONTENT_SEARCH_OPTIONS, ...options },
  });
}

/** Recursive sizes in bytes of folders, keyed by the requested path. `fresh`
 * skips the backend cache and recomputes (used after file operations). */
export function dirSizes(
  paths: string[],
  fresh = false,
): Promise<Record<string, number>> {
  return invoke<Record<string, number>>("fx_dir_sizes", { paths, fresh });
}

/** Options of the preliminary file listing shown while only search filters
 * are typed and the query field is still empty. */
export interface FilterFilesOptions {
  maxResults: number;
  includeHidden: boolean;
  extensions: string[];
}

export const DEFAULT_FILTER_FILES_OPTIONS: FilterFilesOptions = {
  maxResults: 100,
  includeHidden: false,
  extensions: [],
};

/** Regular files under `root` matching the extension filter (preliminary
 * results of the search overlay before any query is typed). */
export function filterFiles(
  root: string,
  options: Partial<FilterFilesOptions> = {},
): Promise<Entry[]> {
  return invoke<Entry[]>("fx_filter_files", {
    root,
    options: { ...DEFAULT_FILTER_FILES_OPTIONS, ...options },
  });
}

/** Sizes and file counts of the disposable junk categories. */
export function cleanupScan(): Promise<CleanupCategory[]> {
  return invoke<CleanupCategory[]>("fx_cleanup_scan");
}

/** Deletes the selected junk categories and returns what was freed/skipped. */
export function cleanupRun(ids: string[]): Promise<CleanupResult> {
  return invoke<CleanupResult>("fx_cleanup_run", { ids });
}

/** Asks the running cleanup to stop after the current file. */
export function cleanupCancel(): Promise<void> {
  return invoke<void>("fx_cleanup_cancel");
}

/** Event emitted after an OS drag-out moved rows: the sources were removed. */
export const DRAG_OUT_DONE_EVENT = "fx://drag-out-done";

/** Starts a native (OS) file drag for `paths`: MOVE by default, COPY with Ctrl. */
export function startFileDrag(paths: string[]): Promise<void> {
  return invoke<void>("fx_start_drag", { paths });
}
