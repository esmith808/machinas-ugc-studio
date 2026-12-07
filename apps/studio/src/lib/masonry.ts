/**
 * Masonry for the Pinterest feed: shortest-column packing in columns at least `PIN_WIDTH` wide,
 * stretched to fill the feed (`fitMasonry`), so pins read at recording size and no band of empty
 * page is left beside them.
 *
 * Every pin's width and height come from the scrape, so the whole layout is known before a
 * single image has loaded and nothing shifts. Packing is in arrival order, so pins that
 * stream in later never move the ones already on screen.
 */

/** The narrowest a column gets; a column is usually a little wider (see `fitMasonry`). */
export const PIN_WIDTH = 260;
export const PIN_GAP = 16;

export interface MasonryInput {
  id: string;
  width: number | null;
  height: number | null;
}

export interface MasonryBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  column: number;
}

export interface MasonryLayout {
  boxes: MasonryBox[];
  /** Height of the tallest column. */
  height: number;
  /** Width of all the columns and the gaps between them. */
  width: number;
}

/** How many columns of at least `columnWidth` fit in `width`. */
export function masonryColumns(width: number, columnWidth = PIN_WIDTH, gap = PIN_GAP): number {
  return Math.max(1, Math.floor((width + gap) / (columnWidth + gap)) || 1);
}

/**
 * The columns for a feed `width` wide: as many as fit at `min`, each stretched so together they
 * fill the width. A feed narrower than one column gets one column of its own width.
 */
export function fitMasonry(width: number, min = PIN_WIDTH, gap = PIN_GAP): { columns: number; columnWidth: number } {
  const columns = masonryColumns(width, min, gap);
  if (!(width > 0)) return { columns, columnWidth: min };
  return { columns, columnWidth: Math.floor((width - (columns - 1) * gap) / columns) };
}

/** A pin's height in the column: its own shape, within a third and three times the column width. */
function boxHeight(item: MasonryInput, columnWidth: number): number {
  const known = item.width && item.height && item.width > 0 && item.height > 0;
  const natural = known ? (columnWidth * item.height!) / item.width! : columnWidth * 1.5;
  return Math.round(Math.min(columnWidth * 3, Math.max(columnWidth / 3, natural)));
}

export function packMasonry(
  items: readonly MasonryInput[],
  options: { columns: number; columnWidth?: number; gap?: number },
): MasonryLayout {
  const columnWidth = options.columnWidth ?? PIN_WIDTH;
  const gap = options.gap ?? PIN_GAP;
  const columns = Math.max(1, Math.floor(options.columns));
  /** Where the next pin in each column starts. */
  const tops = new Array<number>(columns).fill(0);
  const boxes: MasonryBox[] = [];

  for (const item of items) {
    let column = 0;
    for (let c = 1; c < columns; c++) if (tops[c]! < tops[column]!) column = c;
    const h = boxHeight(item, columnWidth);
    boxes.push({ id: item.id, x: column * (columnWidth + gap), y: tops[column]!, w: columnWidth, h, column });
    tops[column] = tops[column]! + h + gap;
  }

  return {
    boxes,
    height: boxes.length ? Math.max(...tops) - gap : 0,
    width: columns * columnWidth + (columns - 1) * gap,
  };
}
