import { describe, expect, it } from "vitest";

import {
  effectiveFilters,
  hasEntryFilters,
  parseByteSize,
  parseModifiedSpec,
  parseQuery,
  parseSizeSpec,
} from "./query";
import { matchesEntryFilters } from "./searchFilters";

const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime();
const TODAY_START = new Date(2026, 11, 21, 0, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

describe("parseByteSize / parseSizeSpec", () => {
  it("parses units case-insensitively", () => {
    expect(parseByteSize("100")).toBe(100);
    expect(parseByteSize("1kb")).toBe(1024);
    expect(parseByteSize("1.5 MB")).toBe(1024 * 1024 * 1.5);
    expect(parseByteSize("2GB")).toBe(2 * 1024 * 1024 * 1024);
    expect(parseByteSize("nope")).toBeNull();
    expect(parseByteSize("-5kb")).toBeNull();
  });

  it("parses comparisons, ranges and renders exact values", () => {
    expect(parseSizeSpec(">1KB")).toEqual({ min: 1025, max: null });
    expect(parseSizeSpec(">=1KB")).toEqual({ min: 1024, max: null });
    expect(parseSizeSpec("<1KB")).toEqual({ min: null, max: 1023 });
    expect(parseSizeSpec("<=1KB")).toEqual({ min: null, max: 1024 });
    expect(parseSizeSpec("10..20")).toEqual({ min: 10, max: 20 });
    expect(parseSizeSpec("..1KB")).toEqual({ min: null, max: 1024 });
    expect(parseSizeSpec("1KB..")).toEqual({ min: 1024, max: null });
    expect(parseSizeSpec("20..10")).toEqual({ min: 10, max: 20 });
    expect(parseSizeSpec("=1KB")).toEqual({ min: 1024, max: 1024 });
    expect(parseSizeSpec("..")).toBeNull();
    expect(parseSizeSpec("abc")).toBeNull();
    expect(parseSizeSpec("5KB..oops")).toBeNull();
  });
});

describe("parseModifiedSpec", () => {
  it("resolves relative windows against now", () => {
    expect(parseModifiedSpec("today", NOW)).toEqual({ min: TODAY_START, max: null });
    expect(parseModifiedSpec("yesterday", NOW)).toEqual({
      min: TODAY_START - DAY,
      max: TODAY_START - 1,
    });
    expect(parseModifiedSpec("7d", NOW)).toEqual({ min: NOW - 7 * DAY, max: null });
    expect(parseModifiedSpec("7days", NOW)).toEqual({ min: NOW - 7 * DAY, max: null });
    expect(parseModifiedSpec("0d", NOW)).toBeNull();
  });

  it("resolves absolute dates and comparisons", () => {
    const day = new Date(2024, 0, 15).getTime();
    expect(parseModifiedSpec("2024-01-15", NOW)).toEqual({
      min: day,
      max: day + DAY - 1,
    });
    expect(parseModifiedSpec(">2024-01-15", NOW)).toEqual({
      min: day + DAY,
      max: null,
    });
    expect(parseModifiedSpec("<2024-01-15", NOW)).toEqual({
      min: null,
      max: day - 1,
    });
    expect(parseModifiedSpec("2024-02-30", NOW)).toBeNull();
    expect(parseModifiedSpec("soon", NOW)).toBeNull();
  });
});

describe("parseQuery", () => {
  it("peels tokens off and keeps the free text as needle", () => {
    const parsed = parseQuery(
      "отчёт  ext:PDF,docx ext:xlsx  size:>1MB  modified:7d  mode:regex  scope:path  limit:15",
      NOW,
    );
    expect(parsed.text).toBe("отчёт");
    expect(parsed.extensions).toEqual(["pdf", "docx", "xlsx"]);
    expect(parsed.size).toEqual({ min: 1024 * 1024 + 1, max: null });
    expect(parsed.modified).toEqual({ min: NOW - 7 * DAY, max: null });
    expect(parsed.mode).toBe("regex");
    expect(parsed.scope).toBe("path");
    expect(parsed.limit).toBe(15);
    expect(parsed.errors).toEqual([]);
  });

  it("defaults to fuzzy name search", () => {
    const parsed = parseQuery("photo", NOW);
    expect(parsed).toMatchObject({
      text: "photo",
      mode: "fuzzy",
      scope: "name",
      extensions: [],
      size: null,
      modified: null,
      limit: null,
    });
  });

  it("leaves unknown keys and bare colons in the free text", () => {
    const parsed = parseQuery("foo:bar http://x #tag", NOW);
    expect(parsed.text).toBe("foo:bar http://x #tag");
    expect(parsed.errors).toEqual([]);
  });

  it("reports malformed tokens but keeps working", () => {
    const parsed = parseQuery(
      "doc size:huge modified:never mode:magic scope:elsewhere limit:0 ext:",
      NOW,
    );
    expect(parsed.text).toBe("doc");
    expect(parsed.errors).toHaveLength(6);
    expect(parsed.mode).toBe("fuzzy");
    expect(parsed.scope).toBe("name");
  });

  it("understands mode:content as the content scope", () => {
    const parsed = parseQuery("needle mode:content", NOW);
    expect(parsed.scope).toBe("content");
    expect(parsed.text).toBe("needle");
  });
});

describe("effectiveFilters", () => {
  it("lets query ext: win over the UI field and merges bounds", () => {
    const parsed = parseQuery("x ext:png size:10..20 modified:today", NOW);
    const filters = effectiveFilters(parsed, {
      extensions: ["jpg"],
      minSize: 15,
      maxAgeMs: DAY,
    });
    expect(filters).toEqual({
      extensions: ["png"],
      minSize: 15,
      maxSize: 20,
      maxAgeMs: DAY,
      minModifiedMs: TODAY_START,
      maxModifiedMs: null,
    });
    expect(hasEntryFilters(filters)).toBe(true);
  });

  it("keeps UI filters when the query has no tokens", () => {
    const parsed = parseQuery("x", NOW);
    expect(
      effectiveFilters(parsed, { extensions: ["jpg"], minSize: 0, maxAgeMs: null }),
    ).toEqual({
      extensions: ["jpg"],
      minSize: 0,
      maxSize: null,
      maxAgeMs: null,
      minModifiedMs: null,
      maxModifiedMs: null,
    });
    expect(
      hasEntryFilters(
        effectiveFilters(parsed, { extensions: [], minSize: 0, maxAgeMs: null }),
      ),
    ).toBe(false);
  });

  it("applies the size and modified ranges through matchesEntryFilters", () => {
    const parsed = parseQuery("x size:10..20 modified:yesterday", NOW);
    const filters = effectiveFilters(parsed, {
      extensions: [],
      minSize: 0,
      maxAgeMs: null,
    });
    const entry = (size: number, modifiedMs: number | null) => ({
      name: "a.txt",
      size,
      modifiedMs,
    });
    expect(matchesEntryFilters(entry(15, TODAY_START - 10), filters, NOW)).toBe(true);
    expect(matchesEntryFilters(entry(21, TODAY_START - 10), filters, NOW)).toBe(false);
    expect(matchesEntryFilters(entry(15, TODAY_START), filters, NOW)).toBe(false);
    expect(matchesEntryFilters(entry(15, null), filters, NOW)).toBe(false);
  });
});
