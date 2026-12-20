// File operation queue with per-operation progress and terminal events.
//
// Long transfers are reported through events because the command returns as
// soon as the worker thread starts: `fx://op-progress` ticks, `fx://op-done`
// settles the promise with `done`/`cancelled`, `fx://op-error` rejects it.
import { listen } from "@tauri-apps/api/event";

import {
  OP_DONE_EVENT,
  OP_ERROR_EVENT,
  OP_PROGRESS_EVENT,
  copyPath,
  deletePath,
  movePath,
  renamePath,
} from "./api";

export type OpStatus = "done" | "cancelled";

export interface OpProgressInfo {
  opId: number;
  bytesDone: number;
  bytesTotal: number | null;
  current: string;
}

export interface OpDoneEvent {
  opId: number;
  status: OpStatus;
}

export interface OpErrorEvent {
  opId: number;
  error: { kind: string; message: string };
}

export type ProgressCallback = (progress: {
  bytesDone: number;
  bytesTotal: number | null;
  current: string;
}) => void;

/** Hooks of a queued copy/move (`runOps`): queue position and byte ticks. */
export interface OpsHooks {
  /** Called when a source starts, with the backend op id and 1-based index. */
  onItemStart?: (opId: number, index: number, total: number, src: string) => void;
  /** Progress of the source currently in flight (bytes of that source). */
  onProgress?: ProgressCallback;
}

/** Hooks of a queued delete (`deleteEntries`): queue position only. */
export interface DeleteHooks {
  /** Called before `path` is removed, with its 1-based index and the total. */
  onItemStart?: (index: number, total: number, path: string) => void;
}

let nextOpId = 0;

/**
 * Runs a single copy/move. Subscribes to all three events before invoking the
 * command so even an instant backend cannot emit `done` before the listeners
 * exist, and unsubscribes from everything once the operation settles.
 */
export async function runOp(
  kind: "copy" | "move",
  src: string,
  dst: string,
  onProgress?: ProgressCallback,
  onOpId?: (opId: number) => void,
): Promise<OpStatus> {
  const opId = ++nextOpId;
  onOpId?.(opId);
  const unlisteners: Array<() => void> = [];
  const teardown = () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };

  const terminal = new Promise<OpStatus>((resolve, reject) => {
    void (async () => {
      unlisteners.push(
        await listen<OpProgressInfo>(OP_PROGRESS_EVENT, (event) => {
          if (event.payload.opId !== opId) {
            return;
          }
          onProgress?.({
            bytesDone: event.payload.bytesDone,
            bytesTotal: event.payload.bytesTotal,
            current: event.payload.current,
          });
        }),
      );
      unlisteners.push(
        await listen<OpDoneEvent>(OP_DONE_EVENT, (event) => {
          if (event.payload.opId !== opId) {
            return;
          }
          resolve(event.payload.status);
        }),
      );
      unlisteners.push(
        await listen<OpErrorEvent>(OP_ERROR_EVENT, (event) => {
          if (event.payload.opId !== opId) {
            return;
          }
          reject(new Error(opErrorMessage(event.payload)));
        }),
      );

      try {
        const transfer = kind === "copy" ? copyPath : movePath;
        await transfer(src, dst, opId);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    })();
  });

  try {
    return await terminal;
  } finally {
    teardown();
  }
}

/** Runs the queue one entry at a time; the first failure aborts the rest and
 * a cancelled item stops the queue before the next source starts.
 *
 * `dst` is the destination DIRECTORY: each source lands in it under its own
 * name, matching clipboard-paste semantics ("copy into folder").
 */
export async function runOps(
  kind: "copy" | "move",
  srcs: string[],
  dst: string,
  hooks?: OpsHooks,
): Promise<OpStatus[]> {
  const statuses: OpStatus[] = [];
  for (let index = 0; index < srcs.length; index += 1) {
    const src = srcs[index];
    if (src === undefined) {
      continue;
    }
    const name = src.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? src;
    const target = `${dst.replace(/[\\/]+$/, "")}\\${name}`;
    const status = await runOp(kind, src, target, hooks?.onProgress, (opId) =>
      hooks?.onItemStart?.(opId, index + 1, srcs.length, src),
    );
    statuses.push(status);
    if (status === "cancelled") {
      break;
    }
  }
  return statuses;
}

/** Deletes entries one by one, through the recycle bin or permanently. */
export async function deleteEntries(
  paths: string[],
  permanent: boolean,
  hooks?: DeleteHooks,
): Promise<void> {
  const total = paths.length;
  for (let index = 0; index < total; index += 1) {
    const path = paths[index];
    if (path === undefined) {
      continue;
    }
    hooks?.onItemStart?.(index + 1, total, path);
    await deletePath(path, permanent);
  }
}

/** Returns the full path of the renamed entry. */
export async function renameEntry(src: string, newName: string): Promise<string> {
  return renamePath(src, newName);
}

function opErrorMessage(payload: OpErrorEvent): string {
  const message = payload.error?.message;
  if (typeof message === "string" && message.length > 0) {
    return message;
  }
  return "file operation failed";
}
