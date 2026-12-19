// Radial conversion menu geometry: a Filee-style donut of target formats that
// opens at the cursor while dragging files with Alt held. Pure math so the
// placement and hit-testing can be tested without a DOM.

export interface Point {
  x: number;
  y: number;
}

/** Distance from the donut center to slice centers. */
export const DONUT_RADIUS = 96;
/** Radius of one round slice button. */
export const DONUT_ITEM_RADIUS = 30;
/** Extra hit radius around a slice button. */
const HIT_SLOP = 6;
/** Space kept between the ring's outer edge and the viewport edge. */
const EDGE_PAD = 6;

/** Cursor position clamped so the whole ring stays inside `width` × `height`;
 * in a viewport smaller than the ring it is centered instead. */
export function donutCenter(
  x: number,
  y: number,
  width: number,
  height: number,
  radius = DONUT_RADIUS,
  itemRadius = DONUT_ITEM_RADIUS,
): Point {
  const pad = radius + itemRadius + EDGE_PAD;
  const clamp = (value: number, max: number): number =>
    max < pad * 2 ? max / 2 : Math.min(Math.max(value, pad), max - pad);
  return { x: clamp(x, width), y: clamp(y, height) };
}

/** Center of slice `index` of `count`, clockwise around the ring from the top. */
export function sliceCenter(
  index: number,
  count: number,
  center: Point,
  radius = DONUT_RADIUS,
): Point {
  const step = (2 * Math.PI) / Math.max(1, count);
  const angle = -Math.PI / 2 + step * index;
  return {
    x: center.x + Math.cos(angle) * radius,
    y: center.y + Math.sin(angle) * radius,
  };
}

/** Index of the slice under the pointer, or -1 over the hub, between slices
 * or outside the ring. */
export function sliceAt(
  x: number,
  y: number,
  center: Point,
  count: number,
  radius = DONUT_RADIUS,
  itemRadius = DONUT_ITEM_RADIUS,
  slop = HIT_SLOP,
): number {
  if (count <= 0) {
    return -1;
  }
  const limit = itemRadius + slop;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const point = sliceCenter(index, count, center, radius);
    const distance = Math.hypot(x - point.x, y - point.y);
    if (distance <= limit && distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}
