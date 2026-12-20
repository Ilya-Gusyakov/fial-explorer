import { describe, expect, it } from "vitest";

import {
  extensionOf,
  matchesEntryFilters,
  parseExtensions,
  type EntryFilters,
} from "./searchFilters";

const NONE: EntryFilters = { extensions: [], minSize: 0, maxAgeMs: null };
const NOW = 1_000_000_000_000;

describe("extensionOf", () => {
  it("returns the lowercased part after the last dot", () => {
    expect(extensionOf("Report.PDF")).toBe("pdf");
    expect(extensionOf("archive.tar.gz")).toBe("gz");
    expect(extensionOf("a.b.")).toBe("");
  });

  it("returns an empty string for names without an extension", () => {
    expect(extensionOf("LICENSE")).toBe("");
    expect(extensionOf(".gitignore")).toBe("");
    expect(extensionOf("")).toBe("");
  });
});

describe("parseExtensions", () => {
  it("splits on commas, semicolons and whitespace, trims and lowercases", () => {
    expect(parseExtensions(" PDF, .docx;txt  Md ")).toEqual([
      "pdf",
      "docx",
      "txt",
      "md",
    ]);
  });

  it("strips leading dots, drops empty tokens and dedupes in order", () => {
    expect(parseExtensions("..PNG, png, , .,; txt .png")).toEqual([
      "png",
      "txt",
    ]);
  });

  it("returns an empty list for blank input", () => {
    expect(parseExtensions("")).toEqual([]);
    expect(parseExtensions("  , ; . ")).toEqual([]);
  });
});

describe("matchesEntryFilters", () => {
  it("accepts everything when no filters are set", () => {
    expect(
      matchesEntryFilters(
        { name: "a.exe", size: 0, modifiedMs: null },
        NONE,
        NOW,
      ),
    ).toBe(true);
  });

  it("filters by extension and rejects extensionless names", () => {
    const filters: EntryFilters = { ...NONE, extensions: ["pdf", "txt"] };
    expect(
      matchesEntryFilters(
        { name: "doc.PDF", size: 1, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(true);
    expect(
      matchesEntryFilters(
        { name: "notes.txt", size: 1, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(true);
    expect(
      matchesEntryFilters(
        { name: "image.png", size: 1, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(false);
    expect(
      matchesEntryFilters(
        { name: "README", size: 1, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps entries at or above minSize", () => {
    const filters: EntryFilters = { ...NONE, minSize: 1024 };
    expect(
      matchesEntryFilters(
        { name: "a.bin", size: 1024, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(true);
    expect(
      matchesEntryFilters(
        { name: "a.bin", size: 1023, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps entries no older than maxAgeMs", () => {
    const filters: EntryFilters = { ...NONE, maxAgeMs: 86_400_000 };
    expect(
      matchesEntryFilters(
        { name: "a.txt", size: 1, modifiedMs: NOW - 86_400_000 },
        filters,
        NOW,
      ),
    ).toBe(true);
    expect(
      matchesEntryFilters(
        { name: "a.txt", size: 1, modifiedMs: NOW - 86_400_001 },
        filters,
        NOW,
      ),
    ).toBe(false);
  });

  it("rejects entries with no date when an age filter is set", () => {
    const filters: EntryFilters = { ...NONE, maxAgeMs: 86_400_000 };
    expect(
      matchesEntryFilters(
        { name: "a.txt", size: 1, modifiedMs: null },
        filters,
        NOW,
      ),
    ).toBe(false);
  });

  it("requires every active filter to match", () => {
    const filters: EntryFilters = {
      extensions: ["md"],
      minSize: 10,
      maxAgeMs: 1000,
    };
    expect(
      matchesEntryFilters(
        { name: "x.md", size: 10, modifiedMs: NOW - 1000 },
        filters,
        NOW,
      ),
    ).toBe(true);
    expect(
      matchesEntryFilters(
        { name: "x.md", size: 9, modifiedMs: NOW },
        filters,
        NOW,
      ),
    ).toBe(false);
    expect(
      matchesEntryFilters(
        { name: "x.md", size: 10, modifiedMs: NOW - 1001 },
        filters,
        NOW,
      ),
    ).toBe(false);
    expect(
      matchesEntryFilters(
        { name: "x.txt", size: 10, modifiedMs: NOW },
        filters,
        NOW,
      ),
    ).toBe(false);
  });
});
