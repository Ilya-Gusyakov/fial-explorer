// Refraction displacement maps for glass elements.
//
// Follows the Snell-law recipe from millkivey/liquid-glass (MIT): a rounded
// edge profile, the angle at which a sight ray bends going through the glass,
// and a canvas-ready RGBA map where R/G carry the x/y shift (128 = no shift).
// The map is consumed by an SVG feDisplacementMap filter.

export interface BendOptions {
  width: number;
  height: number;
  /** Corner radius of the element, px. */
  radius: number;
  /** Width of the rounded bezel where the surface slopes, px. */
  bezel: number;
  /** Glass thickness, px. */
  depth: number;
  /** Height of the glass above the page, px. */
  gap: number;
  /** Refractive index (1.5 = glass, 1.33 = water). */
  ior: number;
}

/** Surface height: t = 0 at the rim, 1 where the flat top begins. */
export function surfaceHeight(t: number): number {
  if (t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return Math.pow(1 - Math.pow(1 - t, 4), 0.25);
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
    const at = i * 4;
    data[at] = 128 + 127 * right;
    data[at + 1] = 128 + 127 * down;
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
