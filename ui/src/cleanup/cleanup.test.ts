import { describe, expect, it } from "vitest";

import {
  CLEANUP_CATEGORIES,
  CLEANUP_PATH,
  cleanupPercent,
  defaultSelection,
  fileCountLabel,
  selectionSummary,
  type CleanupCategory,
} from "./cleanup";

function category(
  id: string,
  bytes: number,
  files: number,
  available = true,
): CleanupCategory {
  return { id, bytes, files, available };
}

describe("defaultSelection", () => {
  it("preselects only safe, available and non-empty categories", () => {
    const selected = defaultSelection([
      category("user-temp", 100, 2),
      category("browser-cache", 0, 0),
      category("crash-dumps", 50, 1, false),
      category("system-temp", 70, 3),
      category("recycle-bin", 300, 4),
    ]);

    expect([...selected].sort()).toEqual(["user-temp"]);
  });

  it("ignores unknown category ids", () => {
    expect(defaultSelection([category("mystery", 10, 1)]).size).toBe(0);
  });
});

describe("selectionSummary", () => {
  const categories = [
    category("user-temp", 100, 2),
    category("browser-cache", 400, 5),
    category("recycle-bin", 900, 9),
    category("crash-dumps", 50, 1, false),
  ];

  it("sums the checked available categories", () => {
    expect(selectionSummary(categories, ["user-temp", "browser-cache"])).toEqual({
      bytes: 500,
      files: 7,
    });
  });

  it("skips unavailable categories and reports zero when nothing is checked", () => {
    expect(selectionSummary(categories, ["crash-dumps"])).toEqual({ bytes: 0, files: 0 });
    expect(selectionSummary(categories, [])).toEqual({ bytes: 0, files: 0 });
  });
});

describe("fileCountLabel", () => {
  it("uses the Russian plural form and thousands separators", () => {
    expect(fileCountLabel(1)).toBe("1 файл");
    expect(fileCountLabel(2)).toBe("2 файла");
    expect(fileCountLabel(5)).toBe("5 файлов");
    expect(fileCountLabel(11)).toBe("11 файлов");
    expect(fileCountLabel(21)).toBe("21 файл");
    expect(fileCountLabel(22)).toBe("22 файла");
    expect(fileCountLabel(1234)).toMatch(/^1\s?234 файла$/);
  });
});

describe("cleanupPercent", () => {
  it("tracks bytes first and falls back to file count for zero-byte sets", () => {
    expect(
      cleanupPercent({
        bytesDone: 25,
        bytesTotal: 100,
        filesDone: 1,
        filesTotal: 4,
        current: "",
      }),
    ).toBe(25);
    expect(
      cleanupPercent({
        bytesDone: 0,
        bytesTotal: 0,
        filesDone: 1,
        filesTotal: 4,
        current: "",
      }),
    ).toBe(25);
    expect(
      cleanupPercent({
        bytesDone: 200,
        bytesTotal: 100,
        filesDone: 4,
        filesTotal: 4,
        current: "",
      }),
    ).toBe(100);
  });

  it("is indeterminate without progress or totals", () => {
    expect(cleanupPercent(null)).toBeNull();
    expect(
      cleanupPercent({
        bytesDone: 0,
        bytesTotal: 0,
        filesDone: 0,
        filesTotal: 0,
        current: "",
      }),
    ).toBeNull();
  });
});

describe("category metadata", () => {
  it("covers every backend category once with a unique path key", () => {
    expect(CLEANUP_PATH).toBe("@cleanup");
    const ids = CLEANUP_CATEGORIES.map((meta) => meta.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "user-temp",
      "browser-cache",
      "crash-dumps",
      "system-temp",
      "recycle-bin",
    ]);
  });
});
