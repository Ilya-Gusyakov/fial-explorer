// Client-side entry filters for the search overlay: extension list parsing and
// the size / age / extension predicate shared by the name and content modes.

/** Parsed filter row: lowercase extensions, size bounds, age / date window. */
export interface EntryFilters {
  /** Lowercase extensions without leading dots; empty means any extension. */
  extensions: string[];
  /** Minimum size in bytes; 0 means any size. */
  minSize: number;
  /** Maximum size in bytes (inclusive); null/undefined means unbounded. */
  maxSize?: number | null;
  /** Maximum age in milliseconds; null means any date. */
  maxAgeMs: number | null;
  /** Earliest allowed modification time (epoch ms); null/undefined = open. */
  minModifiedMs?: number | null;
  /** Latest allowed modification time (epoch ms); null/undefined = open. */
  maxModifiedMs?: number | null;
}

/** The fields `matchesEntryFilters` looks at; `Entry` satisfies it. */
export interface EntryFilterTarget {
  name: string;
  size: number;
  modifiedMs: number | null;
}

/**
 * Extension of `name`: the part after the last dot, lowercased. Empty when
 * there is no dot or the name is a dotfile without an extension.
 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    return "";
  }
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Splits the extensions input on commas, semicolons and whitespace; trims,
 * lowercases, strips leading dots, drops empty tokens and dedupes in order.
 */
export function parseExtensions(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const ext = raw.trim().replace(/^\.+/, "").toLowerCase();
    if (ext === "" || seen.has(ext)) {
      continue;
    }
    seen.add(ext);
    out.push(ext);
  }
  return out;
}

/**
 * Whether `entry` passes every active filter. Empty filters accept anything;
 * an age filter rejects entries whose `modifiedMs` is unknown.
 */
export function matchesEntryFilters(
  entry: EntryFilterTarget,
  filters: EntryFilters,
  now: number,
): boolean {
  if (filters.extensions.length > 0) {
    const ext = extensionOf(entry.name);
    if (
      ext === "" ||
      !filters.extensions.some((wanted) => wanted.toLowerCase() === ext)
    ) {
      return false;
    }
  }
  if (filters.minSize > 0 && entry.size < filters.minSize) {
    return false;
  }
  if (filters.maxSize != null && entry.size > filters.maxSize) {
    return false;
  }
  if (filters.minModifiedMs != null) {
    if (entry.modifiedMs === null || entry.modifiedMs < filters.minModifiedMs) {
      return false;
    }
  }
  if (filters.maxModifiedMs != null) {
    if (entry.modifiedMs === null || entry.modifiedMs > filters.maxModifiedMs) {
      return false;
    }
  }
  if (filters.maxAgeMs !== null) {
    if (entry.modifiedMs === null) {
      return false;
    }
    if (entry.modifiedMs < now - filters.maxAgeMs) {
      return false;
    }
  }
  return true;
}
