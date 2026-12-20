import { describe, expect, it } from "vitest";

import { DEFAULT_SORT, isSortKey, nextSort, sortFoldersBySize, sortOptions } from "./sort";
import type { Entry } from "../fs/api";

function row(path: string, kind: Entry["kind"], size = 0): Entry {
  return {
    name: path.split("\\").pop() ?? path,
    path,
    kind,
    size,
    modifiedMs: 0,
    hidden: false,
  };
}

describe("nextSort", () => {
  it("flips the direction when the active column is clicked again", () => {
    const sorted = nextSort({ key: "name", descending: false }, "name");
    expect(sorted).toEqual({ key: "name", descending: true });
    expect(nextSort(sorted, "name")).toEqual({ key: "name", descending: false });
  });

  it("starts a new column in its natural order", () => {
    expect(nextSort({ key: "name", descending: true }, "size")).toEqual({
      key: "size",
      descending: true,
    });
    expect(nextSort({ key: "size", descending: false }, "modified")).toEqual({
      key: "modified",
      descending: true,
    });
    expect(nextSort({ key: "modified", descending: true }, "name")).toEqual({
      key: "name",
      descending: false,
    });
  });
});

describe("sortOptions and validation", () => {
  it("maps the state to listDir options", () => {
    expect(sortOptions({ key: "size", descending: true })).toEqual({
      sort: "size",
      descending: true,
    });
    expect(sortOptions(DEFAULT_SORT)).toEqual({ sort: "name", descending: false });
  });

  it("recognizes valid sort keys", () => {
    expect(isSortKey("name")).toBe(true);
    expect(isSortKey("modified")).toBe(true);
    expect(isSortKey("date")).toBe(false);
    expect(isSortKey(null)).toBe(false);
  });
});

describe("sortFoldersBySize", () => {
  const dirsAndFiles = [
    row("C:\\a", "dir"),
    row("C:\\b", "dir"),
    row("C:\\c", "dir"),
    row("C:\\big.txt", "file", 900),
    row("C:\\small.txt", "file", 10),
  ];
  const sizes = { "C:\\a": 300, "C:\\b": 100, "C:\\c": 200 };

  it("orders folders by their computed sizes, largest first", () => {
    const sorted = sortFoldersBySize(dirsAndFiles, { key: "size", descending: true }, sizes);
    expect(sorted.map((item) => item.name)).toEqual([
      "a",
      "c",
      "b",
      "big.txt",
      "small.txt",
    ]);
  });

  it("orders folders ascending when the direction is flipped", () => {
    const sorted = sortFoldersBySize(dirsAndFiles, { key: "size", descending: false }, sizes);
    expect(sorted.map((item) => item.name)).toEqual([
      "b",
      "c",
      "a",
      "big.txt",
      "small.txt",
    ]);
  });

  it("keeps files exactly in backend order and leaves the input untouched", () => {
    const before = dirsAndFiles.map((item) => item.name);
    const sorted = sortFoldersBySize(dirsAndFiles, { key: "size", descending: true }, sizes);
    expect(sorted.slice(3)).toEqual([dirsAndFiles[3], dirsAndFiles[4]]);
    expect(dirsAndFiles.map((item) => item.name)).toEqual(before);
  });

  it("treats unknown folder sizes as zero and keeps their relative order", () => {
    const sorted = sortFoldersBySize(
      dirsAndFiles,
      { key: "size", descending: true },
      { "C:\\c": 500 },
    );
    expect(sorted.map((item) => item.name)).toEqual([
      "c",
      "a",
      "b",
      "big.txt",
      "small.txt",
    ]);
  });

  it("does nothing for other sort keys or a single folder", () => {
    expect(sortFoldersBySize(dirsAndFiles, { key: "name", descending: false }, sizes)).toBe(
      dirsAndFiles,
    );
    const oneFolder = [row("C:\\only", "dir"), row("C:\\f.txt", "file", 5)];
    expect(sortFoldersBySize(oneFolder, { key: "size", descending: true }, { "C:\\only": 9 })).toBe(
      oneFolder,
    );
  });
});
