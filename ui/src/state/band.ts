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
