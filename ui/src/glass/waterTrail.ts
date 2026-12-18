// Wake of a swimming object: cursor movement over a panel leaves a wake —
// two diverging wave arms trailing behind the cursor plus transverse ripple
// crests crossing the wake. Everything is a pure function of the recent path
// and the current time, so the canvas layer (components/WaterTrail.tsx) only
// strokes the returned polylines.

export interface TrailPoint {
  x: number;
  y: number;
}

/** A recorded cursor position on a panel, with its timestamp. */
export interface WakePoint {
  x: number;
  y: number;
  /** Timestamp, ms. */
  t: number;
}

export interface WakeSample {
  x: number;
  y: number;
  alpha: number;
}

/** One polyline of the wake (a wave arm or a ripple crest). */
export interface WakeStroke {
  points: WakeSample[];
  width: number;
}

/** How long the wake lingers after the cursor passed, ms. */
export const WAKE_LIFE_MS = 1400;

/** Length of the wake behind the head, px. */
export const WAKE_MAX_LENGTH = 240;

/** Gaps larger than this break the path into separate wakes (a fast flick
 * can skip a lot of pixels between frames; only a real jump should split). */
const WAKE_GAP_DISTANCE = 160;
const WAKE_GAP_MS = 500;

/** Resampling step along the path, px. */
const SAMPLE_STEP = 6;

interface ChainSample {
  x: number;
  y: number;
  t: number;
  /** Arc length from the head, px. */
  s: number;
}

function sampleAt(chain: ChainSample[], s: number): ChainSample | null {
  const first = chain[0];
  const last = chain[chain.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }
  if (s <= first.s) {
    return first;
  }
  if (s >= last.s) {
    return last;
  }
  for (let i = 1; i < chain.length; i += 1) {
    const a = chain[i - 1];
    const b = chain[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    if (s <= b.s) {
      const span = b.s - a.s;
      const u = span === 0 ? 0 : (s - a.s) / span;
      return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        t: a.t + (b.t - a.t) * u,
        s,
      };
    }
  }
  return last;
}

/** Direction of travel (toward the head) and its normal at arc length `s`. */
function frameAt(
  chain: ChainSample[],
  s: number,
): { point: ChainSample; tx: number; ty: number; nx: number; ny: number } | null {
  const point = sampleAt(chain, s);
  if (point === null) {
    return null;
  }
  const before = sampleAt(chain, Math.max(0, s - 0.75));
  const after = sampleAt(chain, Math.min(chain[chain.length - 1]?.s ?? 0, s + 0.75));
  if (before === null || after === null) {
    return null;
  }
  const dx = before.x - after.x;
  const dy = before.y - after.y;
  const length = Math.hypot(dx, dy);
  const tx = length === 0 ? 1 : dx / length;
  const ty = length === 0 ? 0 : dy / length;
  return { point, tx, ty, nx: -ty, ny: tx };
}

/** Builds the wake strokes for the recent cursor path at time `now`. */
export function wakeStrokes(
  points: WakePoint[],
  now: number,
  lifeMs: number = WAKE_LIFE_MS,
  maxLength: number = WAKE_MAX_LENGTH,
): WakeStroke[] {
  const fresh = points.filter((point) => now - point.t >= 0 && now - point.t < lifeMs);
  if (fresh.length < 2) {
    return [];
  }

  // Split the path wherever the cursor jumped (re-entered a panel or paused).
  const segments: WakePoint[][] = [];
  let current: WakePoint[] = [];
  for (const point of fresh) {
    const previous = current[current.length - 1];
    if (
      previous !== undefined &&
      (Math.hypot(point.x - previous.x, point.y - previous.y) > WAKE_GAP_DISTANCE ||
        point.t - previous.t > WAKE_GAP_MS)
    ) {
      if (current.length >= 2) {
        segments.push(current);
      }
      current = [];
    }
    current.push(point);
  }
  if (current.length >= 2) {
    segments.push(current);
  }

  const strokes: WakeStroke[] = [];
  for (const segment of segments) {
    const chain = buildChain(segment, maxLength);
    const total = chain[chain.length - 1]?.s ?? 0;
    if (total < 2) {
      continue;
    }
    const phase = now * 0.0022;

    // Diverging wake arms on both sides of the path.
    for (const side of [1, -1] as const) {
      const arm: WakeSample[] = [];
      for (let s = 0; s <= total + 1e-6; s += SAMPLE_STEP) {
        const frame = frameAt(chain, Math.min(s, total));
        if (frame === null) {
          continue;
        }
        const age = Math.min(1, Math.max(0, (now - frame.point.t) / lifeMs));
        const fade = Math.pow(1 - age, 1.3);
        if (fade <= 0.01) {
          continue;
        }
        const wobble =
          Math.sin(s * 0.06 + phase + side * 1.7) * (1 + 3.5 * age) +
          Math.sin(s * 0.17 - phase * 0.8 + side * 0.6) * (0.5 + 2 * age);
        const lateral = s * 0.34 * (1 + 0.3 * age) + wobble;
        arm.push({
          x: frame.point.x + frame.nx * lateral * side,
          y: frame.point.y + frame.ny * lateral * side,
          alpha: 0.42 * fade * (0.78 + 0.22 * Math.sin(s * 0.11 + side)),
        });
      }
      if (arm.length >= 2) {
        strokes.push({ points: arm, width: 1.5 });
      }
    }

    // Transverse ripple crests crossing the wake, bulging backward.
    for (let station = 10; station < total; station += 24) {
      const frame = frameAt(chain, station);
      if (frame === null) {
        continue;
      }
      const age = Math.min(1, Math.max(0, (now - frame.point.t) / lifeMs));
      const fade = Math.pow(1 - age, 1.3);
      if (fade <= 0.08) {
        continue;
      }
      const reach = station * 0.34 * (1 + 0.3 * age);
      const bulge = 5 + 9 * age;
      const crest: WakeSample[] = [];
      for (let u = -1; u <= 1.001; u += 0.2) {
        crest.push({
          x: frame.point.x + frame.nx * reach * u - frame.tx * bulge * (1 - u * u),
          y: frame.point.y + frame.ny * reach * u - frame.ty * bulge * (1 - u * u),
          alpha: 0.3 * fade * (1 - 0.35 * Math.abs(u)),
        });
      }
      strokes.push({ points: crest, width: 1.2 });
    }

    // Small bow wave right at the head.
    const head = frameAt(chain, 0);
    if (head !== null) {
      const age = Math.min(1, Math.max(0, (now - head.point.t) / lifeMs));
      const fade = Math.pow(1 - age, 1.3);
      if (fade > 0.08) {
        const bow: WakeSample[] = [];
        for (let u = -1; u <= 1.001; u += 0.25) {
          bow.push({
            x: head.point.x + head.nx * 9 * u + head.tx * 3.5 * (1 - u * u),
            y: head.point.y + head.ny * 9 * u + head.ty * 3.5 * (1 - u * u),
            alpha: 0.42 * fade * (1 - 0.3 * Math.abs(u)),
          });
        }
        strokes.push({ points: bow, width: 1.4 });
      }
    }
  }
  return strokes;
}

/** Head→tail chain limited to `maxLength` px behind the head. */
function buildChain(segment: WakePoint[], maxLength: number): ChainSample[] {
  const chain: ChainSample[] = [];
  const last = segment[segment.length - 1];
  if (last === undefined) {
    return chain;
  }
  chain.push({ x: last.x, y: last.y, t: last.t, s: 0 });
  let total = 0;
  for (let i = segment.length - 2; i >= 0; i -= 1) {
    const prev = segment[i];
    const next = segment[i + 1];
    if (prev === undefined || next === undefined) {
      continue;
    }
    const step = Math.hypot(next.x - prev.x, next.y - prev.y);
    if (total + step >= maxLength) {
      const remaining = maxLength - total;
      const ratio = step === 0 ? 0 : remaining / step;
      chain.push({
        x: prev.x + (next.x - prev.x) * ratio,
        y: prev.y + (next.y - prev.y) * ratio,
        t: prev.t + (next.t - prev.t) * ratio,
        s: maxLength,
      });
      total = maxLength;
      break;
    }
    total += step;
    chain.push({ x: prev.x, y: prev.y, t: prev.t, s: total });
  }
  return chain;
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
