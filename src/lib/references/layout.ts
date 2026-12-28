/*
 * Where the works that a paper cites stand on its map. The paper is in the middle. Going around, like a clock, follows
 * the order of the reference list, and the nearer to the middle, the more a work matters. So one picture has both
 * orders, and a work stays in its direction when the list is ranked.
 */

export interface MapPoint {
  x: number;
  y: number;
  /** Its radius */
  size: number;
}

export interface MapLayout {
  points: MapPoint[];
  /** Half the width of the square that holds everything, whose middle is the paper */
  reach: number;
  /** The paper's own radius */
  middle: number;
}

const MIDDLE = 20;
/** Between two works. Long lists stand closer, or each would be too small to see. */
const GAP = 9;
const NARROW_GAP = 4;
const MANY = 120;
/** Free room around the paper, for the names next to it */
const INNER = 54;
const LEAST_REACH = 156;
/** Room that each work gets, as the side of a square */
const ROOM = 23;
const LITTLE_ROOM = 18;
const MARGIN = 24;
const ROUNDS = 200;
/** How strongly a work that was pushed aside goes back to its place */
const PULL = 0.04;

/** The first few are larger. `rank` counts from 0. */
const sizeOf = (rank: number, count: number) => (rank < Math.min(3, count) ? 10 : rank < Math.min(30, Math.max(8, count / 4)) ? 8 : 6);

/** `ranks` has for each work of the list how many matter more */
export function layOutMap(ranks: number[]): MapLayout {
  const count = ranks.length;
  const isLong = count > MANY;
  const gap = isLong ? NARROW_GAP : GAP;
  const outer = Math.max(LEAST_REACH, Math.sqrt(count) * (isLong ? LITTLE_ROOM : ROOM));
  const home = ranks.map((rank, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * (i + 0.5)) / count;
    // Rings further out are longer, so this gives every work the same room
    const far = Math.sqrt(INNER ** 2 + ((outer ** 2 - INNER ** 2) * (rank + 0.5)) / count);
    return { x: far * Math.cos(angle), y: far * Math.sin(angle) };
  });
  const points = home.map(({ x, y }, i) => ({ x, y, size: sizeOf(ranks[i], count) }));
  // Neighbours in the list that matter alike would lie on each other
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const [a, b] = [points[i], points[j]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const least = a.size + b.size + gap;
        if (Math.abs(dx) >= least || Math.abs(dy) >= least) continue;
        const apart = Math.hypot(dx, dy) || 0.01;
        if (apart >= least) continue;
        const by = (least - apart) / 2 / apart;
        a.x -= dx * by;
        a.y -= dy * by;
        b.x += dx * by;
        b.y += dy * by;
      }
    }
    points.forEach((p, i) => {
      p.x += (home[i].x - p.x) * PULL;
      p.y += (home[i].y - p.y) * PULL;
      const far = Math.hypot(p.x, p.y) || 0.01;
      const least = MIDDLE + p.size + gap;
      if (far < least) {
        p.x *= least / far;
        p.y *= least / far;
      }
    });
  }
  return { points, reach: outer + MARGIN, middle: MIDDLE };
}

/** The work that a tap means: the nearest one within a fingertip, or none */
export function nearest(points: MapPoint[], x: number, y: number, within: number): number | null {
  let best: number | null = null;
  let least = within;
  points.forEach((p, i) => {
    const far = Math.max(0, Math.hypot(p.x - x, p.y - y) - p.size);
    if (far < least) [best, least] = [i, far];
  });
  return best;
}

/** More lines than this hide each other */
const MOST_LINES = 150;
/** The works of a long list whose lines are always drawn */
export const TOP = 40;

/** The lines to draw while no work is chosen: all of them, or in a long list those among the works that matter most */
export const linesToDraw = (links: [number, number][], ranks: number[]): [number, number][] =>
  links.length <= MOST_LINES ? links : links.filter(([a, b]) => ranks[a] < TOP && ranks[b] < TOP);

export interface MapName {
  at: number;
  x: number;
  y: number;
  text: string;
}

type Box = [left: number, top: number, right: number, bottom: number];
const meet = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * Finds room for the names of works, in the order of `wanted`, at a text size in the map's own units. The first is the
 * one that is chosen and always gets its name. Another that would cover something goes without. `across` is how far the
 * picture reaches to each side.
 */
export function placeNames({ points, reach, middle }: MapLayout, wanted: { at: number; text: string }[], em: number, across = reach): MapName[] {
  const taken: Box[] = [[-middle, -middle, middle, middle]];
  return wanted.flatMap(({ at, text }, i) => {
    const { x, y, size } = points[at];
    const half = (text.length * em * 0.55) / 2;
    const spots = [
      [0, size + em * 1.2],
      [0, -size - em * 0.6],
      [half + size + em * 0.5, em * 0.33],
      [-half - size - em * 0.5, em * 0.33],
    ].map(([dx, dy]) => {
      const box: Box = [x + dx - half, y + dy - em * 0.85, x + dx + half, y + dy + em * 0.25];
      const isOut = box[0] < -across || box[2] > across || box[1] < -reach || box[3] > reach;
      const covers = points.filter((p, other) => other !== at && meet(box, [p.x - p.size, p.y - p.size, p.x + p.size, p.y + p.size])).length;
      const worth = covers + (taken.some((t) => meet(box, t)) ? 10 : 0) + (isOut ? 100 : 0);
      return { x: x + dx, y: y + dy, box, worth };
    });
    const best = spots.reduce((a, b) => (b.worth < a.worth ? b : a));
    if (best.worth > 0 && i > 0) return [];
    taken.push(best.box);
    return [{ at, text, x: best.x, y: best.y }];
  });
}
