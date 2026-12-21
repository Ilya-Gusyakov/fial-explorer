import { describe, expect, it } from "vitest";

import {
  GRID_CARD_H,
  GRID_GAP,
  GRID_PAD,
  folderViewKey,
  gridBandIndexes,
  gridMetrics,
  gridRowCount,
  gridRowIndexes,
  viewModeFor,
  type GridMetrics,
} from "./grid";

describe("gridMetrics", () => {
  it("fits as many min-width cards as the inner width allows", () => {
    const wide = gridMetrics(500 + GRID_PAD * 2);
    expect(wide.cols).toBe(4);
    expect(wide.cellW).toBeCloseTo((500 - GRID_GAP * 3) / 4, 5);
    expect(wide.cellW).toBeGreaterThanOrEqual(112);
  });

  it("never drops below one column or a positive width", () => {
    const narrow = gridMetrics(40);
    expect(narrow.cols).toBe(1);
    expect(narrow.cellW).toBeGreaterThan(0);
    expect(gridMetrics(0).cols).toBe(1);
    expect(gridMetrics(-100).cellW).toBeGreaterThan(0);
  });
});

describe("grid rows", () => {
  it("counts rows and lists the indexes of each row", () => {
    expect(gridRowCount(0, 4)).toBe(0);
    expect(gridRowCount(9, 4)).toBe(3);
    expect(gridRowIndexes(0, 4, 9)).toEqual([0, 1, 2, 3]);
    expect(gridRowIndexes(2, 4, 9)).toEqual([8]);
    expect(gridRowIndexes(3, 4, 9)).toEqual([]);
  });
});

describe("gridBandIndexes", () => {
  const metrics: GridMetrics = {
    cols: 3,
    cellW: 100,
    cardH: 120,
    gap: 10,
    pad: 10,
  };

  it("picks only cards the band rectangle crosses", () => {
    // Second row starts at 10 + 130 = 140, spans 140..260.
    expect(gridBandIndexes(150, 160, 10, 20, metrics, 8)).toEqual([3]);
    // Touching the last column of row 0 and the first column of row 1.
    expect(gridBandIndexes(0, 150, 10, 115, metrics, 8)).toEqual([0, 3]);
  });

  it("ignores gaps and empty space", () => {
    // y between row 0 (ends at 130) and row 1 (starts at 140).
    expect(gridBandIndexes(132, 136, 0, 1000, metrics, 8)).toEqual([]);
    // Row 2 only has indexes 6 and 7.
    expect(gridBandIndexes(300, 400, 0, 1000, metrics, 8)).toEqual([6, 7]);
    expect(gridBandIndexes(0, 1000, 0, 1000, metrics, 0)).toEqual([]);
  });

  it("uses the default card height from the shared constant", () => {
    expect(gridMetrics(400).cardH).toBe(GRID_CARD_H);
  });
});

describe("viewModeFor", () => {
  it("defaults to list and matches paths case-insensitively", () => {
    const views = { "c:\\pictures": "grid" as const };
    expect(viewModeFor(views, "C:\\Pictures")).toBe("grid");
    expect(viewModeFor(views, "C:\\Pictures\\")).toBe("grid");
    expect(viewModeFor(views, "C:\\Docs")).toBe("list");
    expect(viewModeFor(views, "")).toBe("list");
  });

  it("normalizes folder keys", () => {
    expect(folderViewKey("D:/Games/")).toBe("d:\\games");
    expect(folderViewKey("D:\\Games")).toBe("d:\\games");
  });
});
