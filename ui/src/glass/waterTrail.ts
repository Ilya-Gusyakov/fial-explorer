// Geometry and colour helpers for the ink-in-water cursor trail: the trail is
// a polyline capped at a fixed arc length, so it refreshes its tail instead
// of accumulating over the panel.

export interface TrailPoint {
  x: number;
  y: number;
}

/** Length of the trail behind the cursor, px. */
export const TRAIL_MAX_LENGTH = 140;

/** Minimum distance between recorded cursor samples, px. */
const MIN_STEP = 1.5;

/** Arc length of a polyline, px. */
export function trailLength(points: TrailPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/**
 * Keeps only the last `maxLength` px of the polyline (measured from the head,
 * the newest point). The cut point is interpolated so the kept length is
 * exact: the tail disappears instead of the trail growing forever.
 */
export function trimTrail(points: TrailPoint[], maxLength: number): TrailPoint[] {
  if (points.length < 2) {
    return points.slice();
  }
  if (maxLength <= 0) {
    return points.slice(-1);
  }
  let total = 0;
  for (let i = points.length - 1; i > 0; i -= 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) {
      break;
    }
    const segment = Math.hypot(b.x - a.x, b.y - a.y);
    total += segment;
    if (total >= maxLength) {
      // `total - maxLength` of this segment's head (the a-side) is dropped;
      // the cut point lies that far from `a` toward `b`.
      const cutRatio = segment === 0 ? 0 : (total - maxLength) / segment;
      const cut: TrailPoint = {
        x: a.x + (b.x - a.x) * cutRatio,
        y: a.y + (b.y - a.y) * cutRatio,
      };
      return [cut, ...points.slice(i)];
    }
  }
  return points.slice();
}

/** Appends a cursor sample (ignoring jitter) and trims the tail. */
export function appendTrailPoint(
  points: TrailPoint[],
  point: TrailPoint,
  maxLength: number,
): TrailPoint[] {
  const last = points[points.length - 1];
  if (
    last !== undefined &&
    Math.hypot(point.x - last.x, point.y - last.y) < MIN_STEP
  ) {
    return points;
  }
  return trimTrail([...points, point], maxLength);
}

/** A soft ink blob of the diffusing plume behind the cursor. */
export interface InkBlob {
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

export interface InkBlobOptions {
  /** Length of the trail, px (defaults to TRAIL_MAX_LENGTH). */
  maxLength?: number;
  /** Spacing between sample stations along the path, px. */
  step?: number;
  /** Curling lobes per station. */
  lobes?: number;
  /** Phase offset of the billow pattern. */
  seed?: number;
}

interface PathSample {
  point: TrailPoint;
  /** Unit tangent pointing toward the head. */
  tx: number;
  ty: number;
}

/** Samples the polyline `distance` px from the head (newest point). */
function sampleFromHead(points: TrailPoint[], distance: number): PathSample | null {
  const last = points.length - 1;
  const head = points[last];
  if (head === undefined) {
    return null;
  }
  let remaining = distance;
  for (let i = last; i > 0; i -= 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      continue;
    }
    if (remaining <= length) {
      const t = remaining / length;
      return {
        point: { x: b.x - dx * t, y: b.y - dy * t },
        tx: dx / length,
        ty: dy / length,
      };
    }
    remaining -= length;
  }
  const tail = points[0] ?? head;
  const dx = head.x - tail.x;
  const dy = head.y - tail.y;
  const length = Math.hypot(dx, dy) || 1;
  return { point: { ...tail }, tx: dx / length, ty: dy / length };
}

/**
 * Turns the cursor path into an ink-in-water plume: soft blobs along the last
 * `maxLength` px. The head is dense and compact, the tail billows out (bigger,
 * fainter radii) with curling lateral wobble, like paint diffusing in water.
 * The result depends only on the trimmed path, so nothing accumulates.
 */
export function inkBlobs(points: TrailPoint[], options: InkBlobOptions = {}): InkBlob[] {
  const maxLength = options.maxLength ?? TRAIL_MAX_LENGTH;
  const step = Math.max(1, options.step ?? 4.5);
  const lobes = Math.max(1, options.lobes ?? 3);
  const seed = options.seed ?? 0;
  if (points.length === 0) {
    return [];
  }
  const head = points[points.length - 1];
  if (head === undefined) {
    return [];
  }
  if (points.length === 1) {
    return [{ x: head.x, y: head.y, radius: 4, alpha: 0.5 }];
  }
  const total = Math.min(trailLength(points), maxLength);
  const stations = Math.max(2, Math.round(total / step));
  const blobs: InkBlob[] = [];
  for (let i = 0; i <= stations; i += 1) {
    const s = (i / stations) * total;
    // 0 at the head (fresh ink), 1 at the tail (oldest, most diffused).
    const age = total === 0 ? 0 : s / total;
    const sample = sampleFromHead(points, s);
    if (sample === null) {
      continue;
    }
    const { point, tx, ty } = sample;
    // Perpendicular to the path, for the curling sideways billow.
    const px = -ty;
    const py = tx;
    const baseRadius = 3 + 14 * Math.pow(age, 0.8);
    const baseAlpha = 0.6 * Math.pow(1 - age, 1.25) + 0.04;
    for (let j = 0; j < lobes; j += 1) {
      const phase = j * 2.17 + seed;
      // Two incommensurate sines give an organic, wavy plume edge.
      const wobble =
        Math.sin(s * 0.14 + phase) * 0.6 + Math.sin(s * 0.41 + phase * 2.3) * 0.4;
      const lateral = wobble * (1 + 15 * age);
      const swell = 0.62 + 0.58 * (0.5 + 0.5 * Math.sin(s * 0.21 + phase * 1.7 + 1.3));
      const fade = 0.68 + 0.32 * (0.5 + 0.5 * Math.cos(s * 0.16 + phase * 1.1));
      const lobeScale = j === 0 ? 1 : 0.68;
      blobs.push({
        x: point.x + px * lateral,
        y: point.y + py * lateral,
        radius: baseRadius * swell * lobeScale,
        alpha: baseAlpha * fade * (j === 0 ? 1 : 0.82),
      });
    }
    // Curling wisp peeling off the plume on the opposite side.
    const wispLateral =
      Math.cos(s * 0.19 + seed * 1.3) * (2 + 13 * age) + Math.sin(s * 0.53) * 3;
    blobs.push({
      x: point.x - px * wispLateral,
      y: point.y - py * wispLateral,
      radius: baseRadius * 0.45,
      alpha: baseAlpha * 0.55,
    });
    // Wide, faint diffusion halo around the station.
    blobs.push({
      x: point.x,
      y: point.y,
      radius: baseRadius * 1.8,
      alpha: baseAlpha * 0.24,
    });
  }
  return blobs;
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
