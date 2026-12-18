// Refraction displacement maps for water panels.
//
// Follows the Snell-law recipe from millkivey/liquid-glass (MIT), tuned to
// water instead of glass: refractive index 1.333, a spherical-cap meniscus
// (a water drop held by surface tension, rounder and wider than a ground glass
// bezel) and a slight capillary ripple along the rim. A canvas-ready RGBA map
// carries the x/y shift (128 = no shift) and is consumed by an SVG
// feDisplacementMap filter.

export interface BendOptions {
  width: number;
  height: number;
  /** Corner radius of the element, px. */
  radius: number;
  /** Width of the meniscus where the surface slopes, px. */
  bezel: number;
  /** Water depth, px. */
  depth: number;
  /** Height of the water surface above the page, px. */
  gap: number;
  /** Refractive index (1.333 = water, 1.5 = glass). */
  ior: number;
  /** Capillary ripple strength (0 = still water, ~0.1 = gentle waves). */
  ripple?: number;
}

/** Water meniscus height: t = 0 at the rim, 1 where the flat surface begins.
 * A spherical cap h = sqrt(1 - (1 - t)^2): vertical tangent at the rim,
 * level at the top — the profile of a sessile water drop. */
export function surfaceHeight(t: number): number {
  if (t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return Math.sqrt(1 - Math.pow(1 - t, 2));
}

/** How far aside we look at `d` px inside the rim (Snell's law). */
export function bendAt(d: number, opts: Pick<BendOptions, "bezel" | "depth" | "gap" | "ior">): number {
  const t = d / opts.bezel;
  if (t >= 1) {
    return 0;
  }
  const tt = Math.max(0, t);
  const slope =
    ((surfaceHeight(tt + 0.01) - surfaceHeight(tt)) / 0.01) * (opts.depth / opts.bezel);
  const a = Math.atan(slope);
  const b = Math.asin(Math.sin(a) / opts.ior);
  return (surfaceHeight(tt) * opts.depth + opts.gap) * Math.tan(a - b);
}

/** Largest bend over the bezel — used to normalise the map into 0..255. */
export function maxBend(opts: Pick<BendOptions, "bezel" | "depth" | "gap" | "ior">): number {
  let most = 0;
  const steps = Math.max(8, Math.round(opts.bezel * 2));
  for (let i = 0; i <= steps; i += 1) {
    most = Math.max(most, bendAt((i / steps) * opts.bezel, opts));
  }
  return most;
}

type Arrow = (depth: number, nx: number, ny: number) => [number, number];

function mapPixels(opts: BendOptions, arrow: Arrow): Uint8ClampedArray {
  const { width, height, radius } = opts;
  const ripple = opts.ripple ?? 0;
  const data = new Uint8ClampedArray(width * height * 4);
  const halfW = width / 2;
  const halfH = height / 2;
  for (let i = 0; i < width * height; i += 1) {
    const x = (i % width) + 0.5 - halfW;
    const y = Math.floor(i / width) + 0.5 - halfH;
    // Distance from the corner centre, then how deep the pixel lies from the rim.
    const cx = Math.max(Math.abs(x) - halfW + radius, 0) * Math.sign(x);
    const cy = Math.max(Math.abs(y) - halfH + radius, 0) * Math.sign(y);
    const far = Math.hypot(cx, cy) || 1;
    const depth = Math.max(radius - far, 0);
    // Unit vector pointing toward the centre of the shape.
    const [right, down] = arrow(depth, -cx / far, -cy / far);
    // Capillary ripple: the surface height wavers a little along the rim, so
    // the bend strength breathes instead of being perfectly radial.
    const wave =
      ripple === 0
        ? 1
        : 1 + ripple * Math.sin(x * 0.075 + y * 0.09) * Math.cos(y * 0.055 - x * 0.04);
    const at = i * 4;
    data[at] = 128 + 127 * right * wave;
    data[at + 1] = 128 + 127 * down * wave;
    data[at + 2] = 0;
    data[at + 3] = 255;
  }
  return data;
}

/** Map that bends the page: pixels shift toward the centre by the Snell bend. */
export function displacementPixels(opts: BendOptions): Uint8ClampedArray {
  const most = Math.max(maxBend(opts), 1e-6);
  return mapPixels(opts, (depth, nx, ny) => {
    const amount = bendAt(depth, opts) / most;
    return [nx * amount, ny * amount];
  });
}

/** Map that smears colour along the rim for the chromatic "rainbow" fringe. */
export function turnPixels(opts: BendOptions): Uint8ClampedArray {
  return mapPixels(opts, (depth, nx, ny) => {
    const near = Math.max(0, 1 - (2 * depth) / opts.bezel);
    return [ny * near, -nx * near];
  });
}
