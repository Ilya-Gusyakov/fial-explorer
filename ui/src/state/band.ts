// Hit-testing for the rubber-band selection rectangle: rows are uniform
// height and stacked from the top of the list's inner container, so a
// vertical span maps straight to an index range.

/** Row indexes whose vertical span [top, bottom] (content coords) crosses. */
export function bandIndexes(
  top: number,
  bottom: number,
  rowHeight: number,
  count: number,
): number[] {
  if (count === 0 || rowHeight <= 0 || bottom < 0) {
    return [];
  }
  const first = Math.max(0, Math.floor(top / rowHeight));
  const last = Math.min(count - 1, Math.floor(bottom / rowHeight));
  if (first > last || first >= count) {
    return [];
  }
  const indexes: number[] = [];
  for (let i = first; i <= last; i += 1) {
    indexes.push(i);
  }
  return indexes;
}

/** Auto-scroll direction while the band pointer is near the list edge:
 * -1 up, 1 down, 0 when away from the edges. */
export function edgeScrollDir(
  clientY: number,
  top: number,
  bottom: number,
  edge = 28,
): -1 | 0 | 1 {
  if (clientY < top + edge) {
    return -1;
  }
  if (clientY > bottom - edge) {
    return 1;
  }
  return 0;
}
