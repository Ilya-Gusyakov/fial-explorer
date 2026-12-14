// Pure helpers for the bookmark list kept in the app config.

/** Adds the path unless it is already bookmarked; never mutates the input. */
export function addBookmark(list: string[], path: string): string[] {
  return list.includes(path) ? list : [...list, path];
}

/** Removes the path; missing paths leave the list unchanged. */
export function removeBookmark(list: string[], path: string): string[] {
  return list.filter((entry) => entry !== path);
}
