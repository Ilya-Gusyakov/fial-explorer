import { describe, expect, it } from "vitest";

import {
  WAKE_LIFE_MS,
  WAKE_MAX_LENGTH,
  trailColor,
  wakeStrokes,
  type WakePoint,
  type WakeStroke,
} from "./waterTrail";

function straight(count: number, step: number, startT = 1000, dt = 16): WakePoint[] {
  return Array.from({ length: count }, (_, i) => ({
    x: i * step,
    y: 0,
    t: startT + i * dt,
  }));
}

function samples(strokes: WakeStroke[]) {
  return strokes.flatMap((stroke) => stroke.points);
}

describe("wakeStrokes", () => {
  it("is empty without a path or after the wake has faded", () => {
    expect(wakeStrokes([], 1000)).toEqual([]);
    expect(wakeStrokes([{ x: 0, y: 0, t: 1000 }], 1000)).toEqual([]);
    const path = straight(10, 8);
    const last = path[path.length - 1]!.t;
    expect(wakeStrokes(path, last + WAKE_LIFE_MS)).toEqual([]);
  });

  it("leaves wave arms on both sides of the path plus crossing crests", () => {
    const path = straight(30, 8);
    const strokes = wakeStrokes(path, path[path.length - 1]!.t);
    const all = samples(strokes);
    expect(strokes.length).toBeGreaterThanOrEqual(4);
    expect(all.some((sample) => sample.y > 0)).toBe(true);
    expect(all.some((sample) => sample.y < 0)).toBe(true);
    for (const sample of all) {
      expect(Number.isFinite(sample.x)).toBe(true);
      expect(Number.isFinite(sample.y)).toBe(true);
      expect(sample.alpha).toBeGreaterThan(0);
    }
  });

  it("fades out as time passes", () => {
    const path = straight(30, 8);
    const last = path[path.length - 1]!.t;
    const fresh = samples(wakeStrokes(path, last));
    const later = samples(wakeStrokes(path, last + 700));
    const mean = (list: typeof fresh) =>
      list.reduce((sum, sample) => sum + sample.alpha, 0) / list.length;
    expect(mean(later)).toBeLessThan(mean(fresh));
  });

  it("keeps the wake within the fixed length behind the head", () => {
    const path = straight(300, 8);
    const head = path[path.length - 1]!;
    const all = samples(wakeStrokes(path, head.t));
    expect(all.length).toBeGreaterThan(0);
    for (const sample of all) {
      expect(sample.x).toBeGreaterThanOrEqual(head.x - WAKE_MAX_LENGTH - 20);
      expect(sample.x).toBeLessThanOrEqual(head.x + 10);
    }
  });

  it("breaks the wake where the cursor jumped across the panel", () => {
    const first = straight(12, 8);
    const start = first[first.length - 1]!.t + 16;
    const second = Array.from({ length: 12 }, (_, i) => ({
      x: 400 + i * 8,
      y: 0,
      t: start + i * 16,
    }));
    const all = samples(wakeStrokes([...first, ...second], second[second.length - 1]!.t));
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((sample) => sample.x > 110 && sample.x < 370)).toBe(false);
  });

  it("is deterministic for the same path and time", () => {
    const path = straight(20, 8);
    const now = path[path.length - 1]!.t;
    expect(wakeStrokes(path, now)).toEqual(wakeStrokes(path, now));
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
