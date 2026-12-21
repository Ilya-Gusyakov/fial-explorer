// Search query language of the Ctrl+P overlay: typed `key:value` tokens are
// peeled off the free-text needle and turned into filters, mode and scope.
// Supported keys:
//   ext:png,jpg          extension list (union inside the token)
//   size:>1MB            comparisons, ranges (`10KB..1MB`) and exact values
//   modified:today       today | yesterday | 7d | >YYYY-MM-DD | <YYYY-MM-DD | date
//   mode:fuzzy|substr|exact|regex|glob
//   scope:name|path|content
//   limit:N              cap the number of shown results

import { parseExtensions, type EntryFilters } from "./searchFilters";

export type QueryMode = "fuzzy" | "substr" | "exact" | "regex" | "glob";
export type QueryScope = "name" | "path" | "content";

export interface SizeRange {
  /** Lower bound in bytes (inclusive), null = unbounded. */
  min: number | null;
  /** Upper bound in bytes (inclusive), null = unbounded. */
  max: number | null;
}

export interface ModifiedRange {
  /** Lower bound in epoch ms (inclusive), null = unbounded. */
  min: number | null;
  /** Upper bound in epoch ms (inclusive), null = unbounded. */
  max: number | null;
}

export interface ParsedQuery {
  /** The remaining free text used as the search needle. */
  text: string;
  mode: QueryMode;
  scope: QueryScope;
  extensions: string[];
  size: SizeRange | null;
  modified: ModifiedRange | null;
  limit: number | null;
  /** Human-readable notes about malformed tokens (the rest still works). */
  errors: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const UNIT_FACTORS: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
  tb: 1024 * 1024 * 1024 * 1024,
};

const MODES: ReadonlySet<string> = new Set(["fuzzy", "substr", "exact", "regex", "glob"]);
const SCOPES: ReadonlySet<string> = new Set(["name", "path", "content"]);

/** `1.5MB` → bytes; null when the input is not a size. */
export function parseByteSize(input: string): number | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*(tb|gb|mb|kb|b)?$/i.exec(input.trim());
  if (match === null) {
    return null;
  }
  const value = Number.parseFloat((match[1] ?? "").replace(",", "."));
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  const factor = UNIT_FACTORS[(match[2] ?? "b").toLowerCase()] ?? 1;
  return Math.round(value * factor);
}

/** Parses `>1MB`, `<=500KB`, `10KB..1MB`, `..10MB`, `5MB..`, `=100` or `100`. */
export function parseSizeSpec(spec: string): SizeRange | null {
  const raw = spec.trim();
  if (raw === "") {
    return null;
  }
  const range = raw.split("..");
  if (range.length === 2) {
    const [lowRaw, highRaw] = range;
    const low = (lowRaw ?? "").trim() === "" ? null : parseByteSize(lowRaw ?? "");
    const high = (highRaw ?? "").trim() === "" ? null : parseByteSize(highRaw ?? "");
    if ((lowRaw ?? "").trim() !== "" && low === null) {
      return null;
    }
    if ((highRaw ?? "").trim() !== "" && high === null) {
      return null;
    }
    if (low === null && high === null) {
      return null;
    }
    if (low !== null && high !== null && low > high) {
      return { min: high, max: low };
    }
    return { min: low, max: high };
  }
  const op = /^(>=|<=|>|<|=)?(.*)$/.exec(raw);
  if (op === null) {
    return null;
  }
  const size = parseByteSize(op[2] ?? "");
  if (size === null) {
    return null;
  }
  switch (op[1]) {
    case ">":
      return { min: size + 1, max: null };
    case ">=":
      return { min: size, max: null };
    case "<":
      return { min: null, max: Math.max(0, size - 1) };
    case "<=":
      return { min: null, max: size };
    default:
      return { min: size, max: size };
  }
}

function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Local `YYYY-MM-DD` → midnight epoch ms; null on malformed or impossible dates. */
export function parseLocalDate(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

/** Parses the `modified:` token against `now`. */
export function parseModifiedSpec(spec: string, now: number): ModifiedRange | null {
  const raw = spec.trim().toLowerCase();
  if (raw === "today") {
    return { min: startOfLocalDay(now), max: null };
  }
  if (raw === "yesterday") {
    const today = startOfLocalDay(now);
    return { min: today - DAY_MS, max: today - 1 };
  }
  const days = /^(\d+)\s*d(?:ays?)?$/.exec(raw);
  if (days !== null) {
    const count = Number(days[1]);
    if (!Number.isFinite(count) || count <= 0) {
      return null;
    }
    return { min: now - count * DAY_MS, max: null };
  }
  const op = /^(>=|<=|>|<)?(.+)$/.exec(raw);
  if (op === null) {
    return null;
  }
  const dayStart = parseLocalDate(op[2] ?? "");
  if (dayStart === null) {
    return null;
  }
  const dayEnd = dayStart + DAY_MS - 1;
  switch (op[1]) {
    case ">":
      return { min: dayEnd + 1, max: null };
    case ">=":
      return { min: dayStart, max: null };
    case "<":
      return { min: null, max: dayStart - 1 };
    case "<=":
      return { min: null, max: dayEnd };
    default:
      return { min: dayStart, max: dayEnd };
  }
}

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  "ext",
  "size",
  "modified",
  "mode",
  "scope",
  "limit",
]);

/** Splits a raw query on whitespace, keeping `key:value` tokens intact. */
export function parseQuery(query: string, now: number): ParsedQuery {
  const result: ParsedQuery = {
    text: "",
    mode: "fuzzy",
    scope: "name",
    extensions: [],
    size: null,
    modified: null,
    limit: null,
    errors: [],
  };
  const words: string[] = [];
  for (const token of query.trim().split(/\s+/)) {
    if (token === "") {
      continue;
    }
    const colon = token.indexOf(":");
    const key = colon > 0 ? token.slice(0, colon).toLowerCase() : "";
    if (!KNOWN_KEYS.has(key)) {
      words.push(token);
      continue;
    }
    const value = token.slice(colon + 1).trim();
    if (value === "") {
      result.errors.push(`${key}: пустое значение`);
      continue;
    }
    switch (key) {
      case "ext": {
        const exts = parseExtensions(value);
        if (exts.length === 0) {
          result.errors.push("ext: нужно расширение, например ext:png,jpg");
        } else {
          for (const ext of exts) {
            if (!result.extensions.includes(ext)) {
              result.extensions.push(ext);
            }
          }
        }
        break;
      }
      case "size": {
        const size = parseSizeSpec(value);
        if (size === null) {
          result.errors.push(`size: не понял «${value}» (пример: size:>1MB)`);
        } else {
          result.size = size;
        }
        break;
      }
      case "modified": {
        const modified = parseModifiedSpec(value, now);
        if (modified === null) {
          result.errors.push(
            `modified: не понял «${value}» (today, 7d, >2024-01-01)`,
          );
        } else {
          result.modified = modified;
        }
        break;
      }
      case "mode": {
        const lower = value.toLowerCase();
        if (lower === "content") {
          result.scope = "content";
        } else if (MODES.has(lower)) {
          result.mode = lower as QueryMode;
        } else {
          result.errors.push(
            `mode: неизвестный «${value}» (fuzzy, substr, exact, regex, glob)`,
          );
        }
        break;
      }
      case "scope": {
        const lower = value.toLowerCase();
        if (SCOPES.has(lower)) {
          result.scope = lower as QueryScope;
        } else {
          result.errors.push(`scope: неизвестный «${value}» (name, path, content)`);
        }
        break;
      }
      case "limit": {
        const count = Number(value);
        if (!Number.isInteger(count) || count <= 0) {
          result.errors.push(`limit: нужно целое число больше нуля, а не «${value}»`);
        } else {
          result.limit = count;
        }
        break;
      }
      default:
        break;
    }
  }
  result.text = words.join(" ");
  return result;
}

/** The fields `EffectiveFilters` and `EntryFilters` share. */
export interface EffectiveFilterInput {
  extensions: string[];
  minSize: number;
  maxAgeMs: number | null;
}

/** Whether any filter (UI controls or query tokens) narrows the listing. */
export function hasEntryFilters(filters: EntryFilters): boolean {
  return (
    filters.extensions.length > 0 ||
    filters.minSize > 0 ||
    (filters.maxSize ?? null) !== null ||
    filters.maxAgeMs !== null ||
    (filters.minModifiedMs ?? null) !== null ||
    (filters.maxModifiedMs ?? null) !== null
  );
}

/**
 * Merges the overlay's filter controls with the query tokens: query `ext:`
 * wins over the extension field, size bounds take the stricter limit, and
 * modified ranges are added alongside the age select.
 */
export function effectiveFilters(
  parsed: ParsedQuery,
  ui: EffectiveFilterInput,
): EntryFilters {
  const extensions =
    parsed.extensions.length > 0 ? parsed.extensions : ui.extensions;
  const minSize = Math.max(ui.minSize, parsed.size?.min ?? 0);
  return {
    extensions,
    minSize,
    maxSize: parsed.size?.max ?? null,
    maxAgeMs: ui.maxAgeMs,
    minModifiedMs: parsed.modified?.min ?? null,
    maxModifiedMs: parsed.modified?.max ?? null,
  };
}
