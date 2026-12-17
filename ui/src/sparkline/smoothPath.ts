// Smooth polyline for the load sparklines: a Catmull-Rom spline through the
// sample points, emitted as cubic Bézier segments so the line flows instead of
// breaking into a polyline at every 500 ms sample.

export interface Point {
  x: number;
  y: number;
}

function fmt(value: number): string {
  return value.toFixed(1);
}

/** SVG path data for a Catmull-Rom spline through `points`. */
export function smoothPath(points: Point[]): string {
  const first = points[0];
  if (first === undefined) {
    return "";
  }
  if (points.length === 1) {
    return `M${fmt(first.x)} ${fmt(first.y)}`;
  }

  // Tension 1/6 keeps the curve local: each segment depends on its two
  // neighbours, and end points reuse themselves as missing neighbours.
  let d = `M${fmt(first.x)} ${fmt(first.y)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;

    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(p2.x)} ${fmt(p2.y)}`;
  }
  return d;
}
