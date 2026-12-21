// Grid layout math for the file list: column count from the pane width,
// cell rectangles and rubber-band hits. Pure so the list stays a thin view.

export type ViewMode = "list" | "grid";

export const GRID_MIN_CARD_W = 112;
export const GRID_GAP = 10;
export const GRID_PAD = 10;
export const GRID_CARD_H = 124;

export interface GridMetrics {
  cols: number;
  /** Width of one card (including nothing of the gap). */
  cellW: number;
  cardH: number;
  gap: number;
  pad: number;
}

export function folderViewKey(path: string): string {
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/** Layout remembered for `path`, defaulting to the classic list. */
export function viewModeFor(views: Record<string, ViewMode>, path: string): ViewMode {
  if (path === "") {
    return "list";
  }
  return views[folderViewKey(path)] ?? "list";
}

/** Column count and card width fitting `width` px. */
export function gridMetrics(
  width: number,
  minCard = GRID_MIN_CARD_W,
  gap = GRID_GAP,
  pad = GRID_PAD,
  cardH = GRID_CARD_H,
): GridMetrics {
  const inner = Math.max(1, width - pad * 2);
  const cols = Math.max(1, Math.floor((inner + gap) / (minCard + gap)));
  const cellW = Math.max(1, (inner - gap * (cols - 1)) / cols);
  return { cols, cellW, cardH, gap, pad };
}

export function gridRowCount(count: number, cols: number): number {
  return Math.ceil(count / Math.max(1, cols));
}

/** Entry indexes of one virtual grid row, skipping slots past the end. */
export function gridRowIndexes(row: number, cols: number, total: number): number[] {
  const start = row * cols;
  const out: number[] = [];
  for (let col = 0; col < cols; col += 1) {
    const index = start + col;
    if (index < total) {
      out.push(index);
    }
  }
  return out;
}

/**
 * Content-relative rect (`top`/`bottom`/`left`/`right` inside the scroll
 * content) → indexes of cards the rubber band touches (in reading order).
 */
export function gridBandIndexes(
  top: number,
  bottom: number,
  left: number,
  right: number,
  metrics: GridMetrics,
  total: number,
): number[] {
  const { cols, cellW, cardH, gap, pad } = metrics;
  const stepX = cellW + gap;
  const stepY = cardH + gap;
  const rows = gridRowCount(total, cols);
  if (rows === 0) {
    return [];
  }
  const firstRow = Math.max(0, Math.floor((top - pad) / stepY));
  const lastRow = Math.min(rows - 1, Math.floor((bottom - pad) / stepY));
  const firstCol = Math.max(0, Math.floor((left - pad) / stepX));
  const lastCol = Math.min(cols - 1, Math.floor((right - pad) / stepX));
  const out: number[] = [];
  for (let row = firstRow; row <= lastRow; row += 1) {
    const y0 = pad + row * stepY;
    const y1 = y0 + cardH;
    if (y1 < top || y0 > bottom) {
      continue;
    }
    for (let col = firstCol; col <= lastCol; col += 1) {
      const index = row * cols + col;
      if (index >= total) {
        break;
      }
      const x0 = pad + col * stepX;
      const x1 = x0 + cellW;
      if (x1 < left || x0 > right) {
        continue;
      }
      out.push(index);
    }
  }
  return out;
}
