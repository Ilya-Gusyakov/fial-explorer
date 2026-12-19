import { describe, expect, it } from "vitest";

import { DEFAULT_SORT, isSortKey, nextSort, sortOptions } from "./sort";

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
