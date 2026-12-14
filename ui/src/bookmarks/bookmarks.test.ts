import { describe, expect, it } from "vitest";

import { addBookmark, removeBookmark } from "./bookmarks";

describe("addBookmark", () => {
  it("appends a new path to the list", () => {
    expect(addBookmark([], "C:\\docs")).toEqual(["C:\\docs"]);
  });

  it("keeps an existing path without duplicating it", () => {
    const list = ["C:\\docs", "C:\\work"];

    expect(addBookmark(list, "C:\\docs")).toEqual(["C:\\docs", "C:\\work"]);
  });

  it("returns a new array and leaves the input untouched", () => {
    const list = ["C:\\docs"];

    const next = addBookmark(list, "C:\\work");

    expect(next).not.toBe(list);
    expect(list).toEqual(["C:\\docs"]);
  });
});

describe("removeBookmark", () => {
  it("drops the path equal to the given one", () => {
    expect(removeBookmark(["C:\\docs", "C:\\work"], "C:\\docs")).toEqual([
      "C:\\work",
    ]);
  });

  it("returns the list unchanged when the path is missing", () => {
    expect(removeBookmark(["C:\\docs"], "C:\\other")).toEqual(["C:\\docs"]);
  });

  it("returns a new array and leaves the input untouched", () => {
    const list = ["C:\\docs"];

    const next = removeBookmark(list, "C:\\docs");

    expect(next).not.toBe(list);
    expect(list).toEqual(["C:\\docs"]);
  });
});
