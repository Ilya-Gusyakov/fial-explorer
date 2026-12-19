import { describe, expect, it } from "vitest";

import { bandIndexes, edgeScrollDir } from "./band";

describe("bandIndexes", () => {
  it("selects the rows a band crosses, inclusive of partial rows", () => {
    // 32px rows: band from y=40 (row 1) to y=100 (row 3).
    expect(bandIndexes(40, 100, 32, 10)).toEqual([1, 2, 3]);
  });

  it("keeps a band inside a single row to that row", () => {
    expect(bandIndexes(5, 20, 32, 10)).toEqual([0]);
  });

  it("clamps to the entry count", () => {
    expect(bandIndexes(0, 1000, 32, 3)).toEqual([0, 1, 2]);
  });

  it("is empty above the list, on an empty listing or with zero height", () => {
    expect(bandIndexes(0, 10, 32, 0)).toEqual([]);
    expect(bandIndexes(-20, -5, 32, 10)).toEqual([]);
    expect(bandIndexes(10, 20, 0, 10)).toEqual([]);
  });
});

describe("edgeScrollDir", () => {
  it("scrolls up near the top edge and down near the bottom edge", () => {
    expect(edgeScrollDir(110, 100, 600)).toBe(-1);
    expect(edgeScrollDir(590, 100, 600)).toBe(1);
  });

  it("stays put away from the edges", () => {
    expect(edgeScrollDir(300, 100, 600)).toBe(0);
    expect(edgeScrollDir(128, 100, 600)).toBe(0);
  });
});
