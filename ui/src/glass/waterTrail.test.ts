import { describe, expect, it } from "vitest";

import {
  TRAIL_MAX_LENGTH,
  appendTrailPoint,
  inkBlobs,
  trailColor,
  trailLength,
  trimTrail,
  type TrailPoint,
} from "./waterTrail";

function line(fromX: number, toX: number, step: number): TrailPoint[] {
  const points: TrailPoint[] = [];
  for (let x = fromX; x <= toX; x += step) {
    points.push({ x, y: 0 });
  }
  return points;
}

describe("trimTrail", () => {
  it("keeps the whole path when it is shorter than the limit", () => {
    const points = line(0, 50, 10);
    expect(trimTrail(points, 100)).toEqual(points);
  });

  it("keeps only the last maxLength pixels, cutting the first segment exactly", () => {
    const trimmed = trimTrail(line(0, 300, 10), 100);
    expect(trimmed[0]).toEqual({ x: 200, y: 0 });
    expect(trimmed[trimmed.length - 1]).toEqual({ x: 300, y: 0 });
    expect(trailLength(trimmed)).toBeCloseTo(100, 6);
  });

  it("measures along the path, not as a straight line", () => {
    const zigzag: TrailPoint[] = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 30 },
      { x: 0, y: 30 },
      { x: 0, y: 60 },
    ];
    const trimmed = trimTrail(zigzag, 45);
    expect(trailLength(trimmed)).toBeCloseTo(45, 6);
    expect(trimmed[trimmed.length - 1]).toEqual({ x: 0, y: 60 });
    // 15px of the leg (30,30)->(0,30) is dropped: starts at its midpoint.
    expect(trimmed[0]?.x).toBeCloseTo(15, 6);
    expect(trimmed[0]?.y).toBeCloseTo(30, 6);
  });

  it("never grows past the limit however long the cursor travels", () => {
    let points: TrailPoint[] = [];
    for (let i = 0; i < 2000; i += 1) {
      points = appendTrailPoint(points, { x: i * 3, y: Math.sin(i / 8) * 20 }, TRAIL_MAX_LENGTH);
      expect(trailLength(points)).toBeLessThanOrEqual(TRAIL_MAX_LENGTH + 1e-6);
    }
    expect(points.length).toBeGreaterThan(1);
    expect(points.length).toBeLessThan(200);
  });
});

describe("appendTrailPoint", () => {
  it("ignores sub-pixel jitter", () => {
    const first = appendTrailPoint([], { x: 10, y: 10 }, 100);
    const same = appendTrailPoint(first, { x: 10.4, y: 10.3 }, 100);
    expect(same).toBe(first);
  });

  it("adds a new point and trims to the limit", () => {
    const points = appendTrailPoint(line(0, 90, 10), { x: 130, y: 0 }, 100);
    expect(points[points.length - 1]).toEqual({ x: 130, y: 0 });
    expect(trailLength(points)).toBeCloseTo(100, 6);
  });
});

describe("inkBlobs", () => {
  it("is empty for no path and a single soft dot for one point", () => {
    expect(inkBlobs([])).toEqual([]);
    const dot = inkBlobs([{ x: 5, y: 6 }]);
    expect(dot).toHaveLength(1);
    expect(dot[0]?.x).toBe(5);
    expect(dot[0]?.alpha).toBeGreaterThan(0);
  });

  it("grows and fades from the dense head to the billowed tail", () => {
    const blobs = inkBlobs(line(0, 300, 10), { maxLength: 140 });
    const first = blobs[0];
    const last = blobs[blobs.length - 1];
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    expect(last!.radius).toBeGreaterThan(first!.radius * 2);
    expect(last!.alpha).toBeLessThan(first!.alpha);
  });

  it("stays within the fixed trail length however long the path is", () => {
    const blobs = inkBlobs(line(0, 5000, 10), { maxLength: 140 });
    const head = { x: 5000, y: 0 };
    for (const blob of blobs) {
      expect(Math.hypot(blob.x - head.x, blob.y - head.y)).toBeLessThanOrEqual(140 + 16);
    }
  });

  it("depends only on the trimmed suffix, so old path never accumulates", () => {
    const long = line(0, 400, 10);
    const trimmed = trimTrail(long, 140);
    expect(inkBlobs(long)).toEqual(inkBlobs(trimmed));
  });
});

describe("trailColor", () => {
  it("turns a hex colour into rgba with the given alpha", () => {
    expect(trailColor("#9fe8ff", 0.5)).toBe("rgba(159, 232, 255, 0.5)");
    expect(trailColor("#000000", 0)).toBe("rgba(0, 0, 0, 0)");
  });

  it("falls back to a pale cyan for malformed input", () => {
    expect(trailColor("nope", 0.5)).toBe("rgba(159, 232, 255, 0.5)");
  });
});
