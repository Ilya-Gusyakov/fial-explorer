// Name/path matchers for the non-fuzzy search modes (substr, exact, regex,
// glob) plus a shared subsequence fuzzy predicate. Pure and sync: the overlay
// applies them over a backend listing.

import type { QueryMode } from "./query";

export interface MatcherTarget {
  name: string;
  path: string;
}

export interface CompiledMatcher {
  test(target: MatcherTarget): boolean;
  /** Parse problem of the pattern (bad regex/glob); `test` is always false. */
  error: string | null;
}

/** Classic fzf-style subsequence: every char of `pattern` in order. */
export function fuzzyMatch(text: string, pattern: string): boolean {
  const haystack = text.toLowerCase();
  const needle = pattern.toLowerCase();
  if (needle === "") {
    return true;
  }
  let index = 0;
  for (const char of haystack) {
    if (char === needle[index]) {
      index += 1;
      if (index === needle.length) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Translates a glob pattern into an anchored regular expression source:
 * `*` and `?` never cross `/`, `**` does, `[!abc]` becomes a negated class,
 * `{a,b}` is alternation.
 */
export function globToRegexSource(pattern: string): string {
  let out = "";
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index] ?? "";
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          out += "(?:.*/)?";
          index += 3;
        } else {
          out += ".*";
          index += 2;
        }
        continue;
      }
      out += "[^/]*";
      index += 1;
      continue;
    }
    if (char === "?") {
      out += "[^/]";
      index += 1;
      continue;
    }
    if (char === "[") {
      const end = pattern.indexOf("]", index + 1);
      if (end === -1) {
        out += "\\[";
        index += 1;
        continue;
      }
      let body = pattern.slice(index + 1, end);
      if (body.startsWith("!") || body.startsWith("^")) {
        body = `^${body.slice(1)}`;
      }
      out += `[${body.replace(/\\/g, "\\\\")}]`;
      index = end + 1;
      continue;
    }
    if (char === "{") {
      const end = pattern.indexOf("}", index + 1);
      if (end === -1) {
        out += "\\{";
        index += 1;
        continue;
      }
      const options = pattern
        .slice(index + 1, end)
        .split(",")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      out += `(?:${options.join("|")})`;
      index = end + 1;
      continue;
    }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    index += 1;
  }
  return `^${out}$`;
}

/**
 * Builds a predicate for `pattern` in `mode` over the entry name or full path
 * (`scope`). Matching is case-insensitive; globs and regexes on paths see
 * forward slashes.
 */
export function compileMatcher(
  pattern: string,
  mode: QueryMode,
  scope: "name" | "path" | "content" = "name",
): CompiledMatcher {
  const needle = pattern.trim();
  const subjectOf = (target: MatcherTarget): string =>
    scope === "name" ? target.name : target.path.replace(/\\/g, "/");
  if (needle === "") {
    return { test: () => true, error: null };
  }
  switch (mode) {
    case "fuzzy":
      return { test: (target) => fuzzyMatch(subjectOf(target), needle), error: null };
    case "substr": {
      const lower = needle.toLowerCase();
      return {
        test: (target) => subjectOf(target).toLowerCase().includes(lower),
        error: null,
      };
    }
    case "exact": {
      const lower = needle.toLowerCase();
      return { test: (target) => subjectOf(target).toLowerCase() === lower, error: null };
    }
    case "glob": {
      const normalized = needle.replace(/\\/g, "/");
      // Path globs match from any folder unless they already say otherwise.
      const effective =
        scope === "path" && !normalized.startsWith("**")
          ? `**/${normalized}`
          : normalized;
      const source = globToRegexSource(effective);
      try {
        const re = new RegExp(source, "i");
        return {
          test: (target) => re.test(scope === "name" ? target.name : subjectOf(target)),
          error: null,
        };
      } catch (error) {
        return { test: () => false, error: `glob: ${String(error)}` };
      }
    }
    case "regex": {
      try {
        const re = new RegExp(needle, "i");
        return { test: (target) => re.test(subjectOf(target)), error: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { test: () => false, error: `regex: ${message}` };
      }
    }
    default:
      return { test: () => false, error: `mode: неизвестный режим «${String(mode)}»` };
  }
}
