import { describe, expect, it } from "vitest";

import { causticValue } from "./waterTexture";

describe("causticValue", () => {
  it("stays within 0..1", () => {
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const value = causticValue(x / 32, y / 32);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("is periodic, so the tile repeats seamlessly", () => {
    for (let i = 0; i < 16; i += 1) {
      const t = i / 16;
      expect(causticValue(0, t)).toBeCloseTo(causticValue(1, t), 6);
      expect(causticValue(t, 0)).toBeCloseTo(causticValue(t, 1), 6);
    }
  });

  it("has bright caustic ridges over a mostly dark surface", () => {
    let max = 0;
    let sum = 0;
    const samples = 64;
    for (let y = 0; y < samples; y += 1) {
      for (let x = 0; x < samples; x += 1) {
        const value = causticValue(x / samples, y / samples);
        max = Math.max(max, value);
        sum += value;
      }
    }
    expect(max).toBeGreaterThan(0.5);
    expect(sum / (samples * samples)).toBeLessThan(0.35);
  });
});
