// Column sorting for the file list: state shape, header-click transitions
// and mapping to the `listDir` options. Pure, shared with config parsing.

import type { SortKey } from "../fs/api";

export interface SortState {
  key: SortKey;
  descending: boolean;
}

export const DEFAULT_SORT: SortState = { key: "name", descending: false };

export function isSortKey(value: unknown): value is SortKey {
  return value === "name" || value === "size" || value === "modified";
}

/**
 * Header click: clicking the active column flips the direction; a new column
 * starts in its natural order (name A→Z, size and date largest/newest first).
 */
export function nextSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) {
    return { key, descending: !current.descending };
  }
  return { key, descending: key !== "name" };
}

/** Sorting subset of `listDir` options. */
export function sortOptions(sort: SortState): Pick<{ sort: SortKey; descending: boolean }, "sort" | "descending"> {
  return { sort: sort.key, descending: sort.descending };
}
