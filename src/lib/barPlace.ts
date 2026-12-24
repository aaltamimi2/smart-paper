/** Where the play bar stands, as a share of the free room: 0 is left or top, 1 is right or bottom. */
export interface Spot {
  x: number;
  y: number;
}

export interface BarPlace extends Spot {
  /** Shrunk to a pill with only the play button and what is being read */
  small: boolean;
}

/** At the bottom, in the middle */
export const HOME: Spot = { x: 0.5, y: 1 };

/** How near to an edge, or to the middle, the bar lets itself be pulled in, in pixels */
const EDGE_PULL = 56;
const MIDDLE_PULL = 32;

/** Where a bar that is let go at `spot` comes to rest. `free` is the room it has to move in, in pixels. */
export function settle(spot: Spot, free: { x: number; y: number }): Spot {
  const pull = (at: number, room: number, middle: boolean) => {
    // With little room, as for the pill on a phone, every place still gets its share of it
    const edge = Math.min(EDGE_PULL / room, 0.3);
    if (at < edge) return 0;
    if (1 - at < edge) return 1;
    if (middle && Math.abs(at - 0.5) < Math.min(MIDDLE_PULL / room, 0.2)) return 0.5;
    return at;
  };
  return { x: free.x < 24 ? 0.5 : pull(spot.x, free.x, true), y: pull(spot.y, free.y, false) };
}

/** The next of three places to each side: an edge, the middle, the other edge. */
export function step(spot: Spot, x: number, y: number): Spot {
  const next = (at: number, by: number) => {
    if (!by) return at;
    const stops = [0, 0.5, 1].filter((s) => (by > 0 ? s > at + 0.01 : s < at - 0.01));
    return (by > 0 ? stops[0] : stops[stops.length - 1]) ?? at;
  };
  return { x: next(spot.x, x), y: next(spot.y, y) };
}

/** In the middle of the top or bottom edge there is room for one wide row */
export const isWide = ({ x, y }: Spot): boolean => x === 0.5 && (y === 0 || y === 1);

/** Space between the bar and the text beside it */
const GAP = 8;

/**
 * How much of a column's height the bar takes, from the top or from the bottom, whichever leaves more
 * of the column free. Nothing when the bar stands beside the column.
 */
export function coverOf(
  bar: { left: number; right: number; top: number; bottom: number },
  view: { top: number; bottom: number },
  column: { left: number; right: number } | null
): { top: number; bottom: number } {
  if (!column || bar.right <= column.left || bar.left >= column.right) return { top: 0, bottom: 0 };
  const above = bar.top - view.top;
  const below = view.bottom - bar.bottom;
  return above >= below
    ? { top: 0, bottom: Math.max(0, view.bottom - bar.top + GAP) }
    : { top: Math.max(0, bar.bottom - view.top + GAP), bottom: 0 };
}
