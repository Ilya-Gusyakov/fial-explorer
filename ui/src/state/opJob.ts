// Operation job model and pure view helpers for the floating operation panel
// (OpPanel.tsx) that reports copy/move/delete progress.

export type OpKind = "copy" | "move" | "delete";

export type OpState = "running" | "done" | "cancelled" | "error";

export interface OpJob {
  id: number;
  kind: OpKind;
  /** Delete without the recycle bin. */
  permanent: boolean;
  /** 1-based index of the item being processed and the queue length. */
  index: number;
  count: number;
  /** Base name and full path of the current source item. */
  name: string;
  path: string;
  /** Bytes copied for the current transfer item (transfers only). */
  bytesDone: number;
  /**
   * Bytes to copy for the current transfer item: null until the backend has
   * measured the tree (and always null for deletes).
   */
  bytesTotal: number | null;
  /** Backend op id of the running transfer (cancel handle); null for delete. */
  opId: number | null;
  /** Cancel has been requested for this job. */
  cancelling: boolean;
  state: OpState;
  /** Failure text once the state is "error". */
  error?: string;
}

/** Last path segment of `path` (its display name); the input when empty. */
export function baseNameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/**
 * Progress percentage for the panel bar, or null when it is indeterminate.
 * Transfers measure bytes; deletes have no byte ticks, so their bar advances
 * half an item ahead for the item currently being removed.
 */
export function opPercent(job: OpJob): number | null {
  if (job.state === "done") {
    return 100;
  }
  if (job.state !== "running") {
    return null;
  }
  if (job.kind === "delete") {
    if (job.count <= 1) {
      return null;
    }
    return Math.round(((job.index - 0.5) / job.count) * 100);
  }
  if (job.bytesTotal !== null && job.bytesTotal > 0) {
    return Math.min(100, Math.floor((job.bytesDone / job.bytesTotal) * 100));
  }
  return null;
}

/** Panel heading: the operation while running, then its outcome. */
export function opTitle(job: OpJob): string {
  switch (job.state) {
    case "done":
      return "Готово";
    case "cancelled":
      return "Отменено";
    case "error":
      return "Ошибка";
    case "running":
      switch (job.kind) {
        case "copy":
          return "Копирование";
        case "move":
          return "Перемещение";
        case "delete":
          return "Удаление";
      }
  }
}

/** Smaller line under the job name: bytes or delete mode, then the outcome. */
export function opDetail(job: OpJob, formatBytes?: (bytes: number) => string): string {
  if (job.state === "error") {
    return job.error ?? "Операция не выполнена";
  }
  if (job.state === "cancelled") {
    return "Операция отменена";
  }
  if (job.state === "done") {
    switch (job.kind) {
      case "copy":
        return "Скопировано";
      case "move":
        return "Перемещено";
      case "delete":
        return "Удалено";
    }
  }
  if (job.kind === "delete") {
    return job.permanent ? "Безвозвратно" : "В корзину";
  }
  if (job.bytesTotal === null) {
    return "Подготовка…";
  }
  const format = formatBytes ?? ((bytes: number) => `${bytes} Б`);
  return `${format(job.bytesDone)} из ${format(job.bytesTotal)}`;
}
