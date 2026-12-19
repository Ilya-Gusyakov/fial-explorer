import { describe, expect, it } from "vitest";

import {
  DONUT_ITEM_RADIUS,
  DONUT_RADIUS,
  donutCenter,
  sliceAt,
  sliceCenter,
} from "./donut";

describe("donutCenter", () => {
  it("keeps the cursor position when the whole ring fits", () => {
    expect(donutCenter(500, 400, 1200, 800)).toEqual({ x: 500, y: 400 });
  });

  it("clamps near the viewport edges so every slice stays on screen", () => {
    const pad = DONUT_RADIUS + DONUT_ITEM_RADIUS + 6;
    expect(donutCenter(10, 10, 1200, 800)).toEqual({ x: pad, y: pad });
    expect(donutCenter(1190, 790, 1200, 800)).toEqual({
      x: 1200 - pad,
      y: 800 - pad,
    });
  });

  it("centres in a viewport smaller than the donut", () => {
    expect(donutCenter(5, 5, 120, 90)).toEqual({ x: 60, y: 45 });
  });
});

describe("sliceCenter", () => {
  const center = { x: 500, y: 400 };

  it("puts the first slice straight above the center", () => {
    const p = sliceCenter(0, 6, center);
    expect(p.x).toBeCloseTo(500);
    expect(p.y).toBeCloseTo(400 - DONUT_RADIUS);
  });

  it("lays slices clockwise around the ring", () => {
    const right = sliceCenter(1, 4, center);
    expect(right.x).toBeCloseTo(500 + DONUT_RADIUS);
    expect(right.y).toBeCloseTo(400);
    const left = sliceCenter(3, 4, center);
    expect(left.x).toBeCloseTo(500 - DONUT_RADIUS);
    expect(left.y).toBeCloseTo(400);
  });
});

describe("sliceAt", () => {
  const center = { x: 500, y: 400 };
  const count = 7;

  it("hits every slice at its own center", () => {
    for (let index = 0; index < count; index += 1) {
      const p = sliceCenter(index, count, center);
      expect(sliceAt(p.x, p.y, center, count)).toBe(index);
    }
  });

  it("misses the middle bullet and empty space outside the ring", () => {
    expect(sliceAt(500, 400, center, count)).toBe(-1);
    expect(sliceAt(500, 100, center, count)).toBe(-1);
    expect(sliceAt(10, 10, center, count)).toBe(-1);
  });

  it("does not light a slice between two neighbours", () => {
    // 8 slices = 45° apart; halfway between slices 0 and 1 at ring radius
    // is ~37.5 px from either center, just outside the 36 px hit radius.
    const gapAngle = -Math.PI / 2 + Math.PI / 8;
    const x = 500 + Math.cos(gapAngle) * DONUT_RADIUS;
    const y = 400 + Math.sin(gapAngle) * DONUT_RADIUS;
    expect(sliceAt(x, y, center, 8)).toBe(-1);
  });

  it("accepts a little slop just outside the circle", () => {
    const top = sliceCenter(0, count, center);
    expect(
      sliceAt(top.x, top.y - DONUT_ITEM_RADIUS - 3, center, count),
    ).toBe(0);
    expect(
      sliceAt(top.x, top.y - DONUT_ITEM_RADIUS - 20, center, count),
    ).toBe(-1);
  });

  it("returns -1 without targets", () => {
    expect(sliceAt(500, 300, center, 0)).toBe(-1);
  });
});
