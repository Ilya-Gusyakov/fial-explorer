// Water ripples from the cursor: moving over a panel drops small disturbances
// that spread into expanding rings and fade, like a fingertip brushing a
// water surface. Pure geometry/colour helpers live here so the canvas layer
// (components/WaterTrail.tsx) only renders them.

export interface TrailPoint {
  x: number;
  y: number;
}

/** How long one ripple lives, ms. */
export const RIPPLE_LIFE_MS = 1100;

/** Distance the cursor must travel before another ripple is dropped, px. */
export const RIPPLE_SPAWN_DISTANCE = 34;

/** Cap of live ripples per panel; the oldest are dropped first. */
export const MAX_RIPPLES_PER_PANEL = 16;

/** One disturbance on a panel, in panel-local coordinates. */
export interface Ripple {
  x: number;
  y: number;
  /** Timestamp when the disturbance appeared, ms. */
  born: number;
}

/** One expanding ring of a ripple. */
export interface RippleRing {
  x: number;
  y: number;
  radius: number;
  width: number;
  alpha: number;
}

/**
 * Expands one ripple at time `now`: a leading ring plus a lagging second ring
 * (like a drop hitting water). Rings grow fast at first, slow down, thin out
 * and fade; nothing is returned once the ripple has settled.
 */
export function rippleRings(
  ripple: Ripple,
  now: number,
  lifeMs: number = RIPPLE_LIFE_MS,
): RippleRing[] {
  const age = (now - ripple.born) / lifeMs;
  if (age <= 0 || age >= 1) {
    return [];
  }
  const rings: RippleRing[] = [];
  for (let i = 0; i < 2; i += 1) {
    const local = age - i * 0.22;
    if (local <= 0) {
      continue;
    }
    // Fast initial spread that eases out as the ring loses energy.
    const spread = 1 - Math.pow(1 - local, 2.4);
    rings.push({
      x: ripple.x,
      y: ripple.y,
      radius: 4 + 26 * spread + i * 3,
      width: 1.7 * (1 - local * 0.6),
      alpha: 0.5 * Math.pow(1 - local, 1.7),
    });
  }
  return rings;
}

const FALLBACK_RGB: [number, number, number] = [159, 232, 255];
const HEX = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;

/** `#rrggbb` + alpha → `rgba(r, g, b, a)`; malformed input uses a pale cyan. */
export function trailColor(hex: string, alpha: number): string {
  const match = HEX.exec(hex);
  const [r, g, b] =
    match === null
      ? FALLBACK_RGB
      : [
          Number.parseInt(match[1] ?? "9f", 16),
          Number.parseInt(match[2] ?? "e8", 16),
          Number.parseInt(match[3] ?? "ff", 16),
        ];
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
