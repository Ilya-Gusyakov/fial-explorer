// Drag payload of the internal file drag-and-drop. The module-level copy lets
// dragover handlers (which cannot read DataTransfer data by spec) know what is
// being dragged; the dataTransfer fallback carries it for completeness.

export const DRAG_MIME = "application/x-fx-paths";

export interface DragPayload {
  paths: string[];
}

let current: DragPayload | null = null;

export function setDragPayload(payload: DragPayload | null): void {
  current = payload;
}

export function getDragPayload(): DragPayload | null {
  return current;
}

export function clearDragPayload(): void {
  current = null;
}

/** Payload from the in-page state, falling back to the dataTransfer copy. */
export function readDragPayload(dataTransfer: DataTransfer | null): DragPayload | null {
  if (current !== null) {
    return current;
  }
  if (dataTransfer === null) {
    return null;
  }
  try {
    const raw = dataTransfer.getData(DRAG_MIME);
    if (raw === "") {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      Array.isArray((parsed as { paths?: unknown }).paths)
    ) {
      const paths = (parsed as { paths: unknown[] }).paths.filter(
        (item): item is string => typeof item === "string",
      );
      return paths.length > 0 ? { paths } : null;
    }
  } catch {
    return null;
  }
  return null;
}
