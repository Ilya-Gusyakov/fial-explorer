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
): Promise<OpStatus> {
  const opId = ++nextOpId;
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

/** Runs the queue one entry at a time; the first failure aborts the rest.
 *
 * `dst` is the destination DIRECTORY: each source lands in it under its own
 * name, matching clipboard-paste semantics ("copy into folder").
 */
export async function runOps(
  kind: "copy" | "move",
  srcs: string[],
  dst: string,
  onProgress?: ProgressCallback,
): Promise<OpStatus[]> {
  const statuses: OpStatus[] = [];
  for (const src of srcs) {
    const name = src.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? src;
    const target = `${dst.replace(/[\\/]+$/, "")}\\${name}`;
    statuses.push(await runOp(kind, src, target, onProgress));
  }
  return statuses;
}

/** Deletes entries one by one, through the recycle bin or permanently. */
export async function deleteEntries(paths: string[], permanent: boolean): Promise<void> {
  for (const path of paths) {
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
