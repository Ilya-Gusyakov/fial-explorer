import { describe, expect, it } from "vitest";

import {
  bendAt,
  displacementPixels,
  maxBend,
  rimPixels,
  surfaceHeight,
  turnPixels,
  type BendOptions,
} from "./refraction";

function base(overrides: Partial<BendOptions> = {}): BendOptions {
  return { width: 28, height: 26, radius: 10, bezel: 8, depth: 10, gap: 3, ior: 1.5, ...overrides };
}

function pixel(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, data[i + 3] ?? 0];
}

describe("surfaceHeight", () => {
  it("goes from 0 at the rim to 1 where the flat top begins", () => {
    expect(surfaceHeight(0)).toBe(0);
    expect(surfaceHeight(1)).toBe(1);
    expect(surfaceHeight(0.5)).toBeGreaterThan(0.5);
    expect(surfaceHeight(0.5)).toBeLessThan(1);
  });

  it("is monotonic", () => {
    let previous = -1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const value = surfaceHeight(t);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = value;
    }
  });
});

describe("bendAt", () => {
  it("is zero beyond the bezel and positive at the rim", () => {
    const o = base();
    expect(bendAt(o.bezel, o)).toBe(0);
    expect(bendAt(o.bezel * 2, o)).toBe(0);
    expect(bendAt(0, o)).toBeGreaterThan(0);
  });

  it("peaks inside the bezel and fades to zero", () => {
    const o = base();
    const most = maxBend(o);
    expect(most).toBeGreaterThan(0.5);
    expect(bendAt(o.bezel * 0.99, o)).toBeLessThan(most);
    expect(bendAt(0.5, o)).toBeLessThanOrEqual(most);
  });

  it("higher refractive index bends more, bigger gap bends more", () => {
    const o = base();
    expect(maxBend({ ...o, ior: 2.4 })).toBeGreaterThan(maxBend({ ...o, ior: 1.2 }));
    expect(maxBend({ ...o, gap: 6 })).toBeGreaterThan(maxBend({ ...o, gap: 1 }));
  });
});

describe("displacementPixels", () => {
  it("produces a full RGBA map with a neutral centre", () => {
    const o = base();
    const data = displacementPixels(o);
    expect(data.length).toBe(o.width * o.height * 4);
    expect(pixel(data, o.width, 14, 13)).toEqual([128, 128, 0, 255]);
  });

  it("shifts toward the centre at the rim", () => {
    const o = base();
    const data = displacementPixels(o);
    const left = pixel(data, o.width, 0, 13);
    // Left edge: shifted right (toward the centre) -> red above 128, green neutral.
    expect(left[0]).toBeGreaterThan(128);
    expect(left[1]).toBe(128);
    expect(left[3]).toBe(255);

    const top = pixel(data, o.width, 14, 0);
    // Top edge: shifted down (toward the centre) -> green above 128.
    expect(top[1]).toBeGreaterThan(128);
  });

  it("every pixel has full alpha", () => {
    const data = displacementPixels(base());
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBe(255);
    }
  });
});

describe("turnPixels", () => {
  it("is neutral in the centre and non-neutral along the rim", () => {
    const o = base();
    const data = turnPixels(o);
    expect(pixel(data, o.width, 14, 13)).toEqual([128, 128, 0, 255]);
    const left = pixel(data, o.width, 0, 13);
    expect(left[0] !== 128 || left[1] !== 128).toBe(true);
  });
});

describe("rimPixels", () => {
  it("is transparent in the centre and coloured along the rim", () => {
    const o = base();
    const data = rimPixels(o, 0.6);
    const centre = pixel(data, o.width, 14, 13);
    expect(centre[3]).toBe(0);
    const left = pixel(data, o.width, 0, 13);
    expect(left[3]).toBeGreaterThan(100);
    // A saturated rainbow colour, not grey.
    const rgb = [left[0] ?? 0, left[1] ?? 0, left[2] ?? 0];
    expect(Math.max(...rgb) - Math.min(...rgb)).toBeGreaterThan(40);
  });

  it("hue differs between the left and the top edge", () => {
    const o = base();
    const data = rimPixels(o, 0.6);
    const left = pixel(data, o.width, 0, 13);
    const top = pixel(data, o.width, 14, 0);
    expect(left.slice(0, 3)).not.toEqual(top.slice(0, 3));
  });
});
