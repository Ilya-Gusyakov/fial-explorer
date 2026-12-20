// Column sorting for the file list: state shape, header-click transitions
// and mapping to the `listDir` options. Pure, shared with config parsing.

import type { Entry, SortKey } from "../fs/api";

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

/**
 * Backend listings already order every kind of row by size, but folders carry
 * no size there (always 0). When the list is sorted by size the folder rows
 * are re-ordered here by their asynchronously computed sizes; files keep the
 * backend order. Unknown folder sizes count as 0, and the stable sort keeps
 * their previous order until the real size arrives.
 */
export function sortFoldersBySize(
  entries: Entry[],
  sort: SortState,
  folderSizes: Record<string, number>,
): Entry[] {
  if (sort.key !== "size") {
    return entries;
  }
  const slots: number[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index]?.kind === "dir") {
      slots.push(index);
    }
  }
  if (slots.length < 2) {
    return entries;
  }
  const folders = slots.map((slot) => entries[slot]!);
  folders.sort((left, right) => {
    const leftSize = folderSizes[left.path] ?? 0;
    const rightSize = folderSizes[right.path] ?? 0;
    return sort.descending ? rightSize - leftSize : leftSize - rightSize;
  });
  const sorted = entries.slice();
  slots.forEach((slot, index) => {
    sorted[slot] = folders[index]!;
  });
  return sorted;
}
