import { describe, expect, it } from "vitest";

import { RIPPLE_LIFE_MS, rippleRings, trailColor } from "./waterTrail";

describe("rippleRings", () => {
  const ripple = { x: 100, y: 60, born: 1000 };

  it("is empty before the disturbance and after it settles", () => {
    expect(rippleRings(ripple, 1000)).toEqual([]);
    expect(rippleRings(ripple, 999)).toEqual([]);
    expect(rippleRings(ripple, 1000 + RIPPLE_LIFE_MS)).toEqual([]);
    expect(rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 2)).toEqual([]);
  });

  it("starts with one ring and gains a lagging second ring", () => {
    const early = rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 0.1);
    const later = rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 0.5);
    expect(early).toHaveLength(1);
    expect(later).toHaveLength(2);
    expect(later[1]!.radius).toBeLessThan(later[0]!.radius);
  });

  it("grows and fades as it ages", () => {
    const early = rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 0.15)[0]!;
    const late = rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 0.7)[0]!;
    expect(late.radius).toBeGreaterThan(early.radius);
    expect(late.alpha).toBeLessThan(early.alpha);
    expect(late.width).toBeLessThan(early.width);
  });

  it("rings stay centred on the disturbance", () => {
    for (const ring of rippleRings(ripple, 1000 + RIPPLE_LIFE_MS * 0.5)) {
      expect(ring.x).toBe(ripple.x);
      expect(ring.y).toBe(ripple.y);
    }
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
