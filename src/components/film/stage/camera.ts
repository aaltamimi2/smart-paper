import type { Box, FilmPanel } from '../../../types/film.ts';
import type { Rect } from './layout.ts';

export interface Size {
  w: number;
  h: number;
}

/** Where a picture lies in the window: its upper left corner, and how many pixels one of its own takes */
export interface View {
  x: number;
  y: number;
  scale: number;
}

const WHOLE: Box = [0, 0, 1, 1];

export function union(boxes: Box[]): Box {
  if (!boxes.length) return WHOLE;
  const x = Math.min(...boxes.map((b) => b[0]));
  const y = Math.min(...boxes.map((b) => b[1]));
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
}

/** Cuts a box to the picture, and gives the whole picture for one that makes no sense */
export function sound(box: Box | undefined): Box {
  if (!Array.isArray(box) || box.length !== 4 || box.some((n) => !Number.isFinite(n))) return WHOLE;
  const x = Math.max(0, Math.min(1, box[0]));
  const y = Math.max(0, Math.min(1, box[1]));
  const cut: Box = [x, y, Math.min(1, box[0] + box[2]) - x, Math.min(1, box[1] + box[3]) - y];
  return cut[2] > 0.01 && cut[3] > 0.01 ? cut : WHOLE;
}

/** Puts a part of the picture into the middle of the window, as large as it fits. `most` limits how far a picture is blown up. */
export function lookAt(box: Box, picture: Size, window: Size, most: number): View {
  const w = box[2] * picture.w;
  const h = box[3] * picture.h;
  const scale = Math.min(window.w / w, window.h / h, most);
  return { scale, x: (window.w - w * scale) / 2 - box[0] * picture.w * scale, y: (window.h - h * scale) / 2 - box[1] * picture.h * scale };
}

/** Where a part of the picture is in the window */
export const placeOf = (box: Box, picture: Size, view: View): Rect => ({
  x: view.x + box[0] * picture.w * view.scale,
  y: view.y + box[1] * picture.h * view.scale,
  w: box[2] * picture.w * view.scale,
  h: box[3] * picture.h * view.scale,
});

/** Below this many pixels for each of its own, the print in a figure is too small to read */
const READABLE = 0.42;
/** Fewer words than this at one stop would be a rush */
const WORDS_A_STOP = 5;

/**
 * Where the camera goes by itself while the voice speaks about a whole figure that is too small to read, as on a
 * phone: first all of it, then its panels in their order, a few at a time where there are many. Null is the whole figure.
 */
export function tour(panels: Pick<FilmPanel, 'box'>[], picture: Size, window: Size, word: number, words: number): Box | null {
  const whole = lookAt(WHOLE, picture, window, Infinity).scale;
  if (whole >= READABLE || panels.length < 2) return null;
  const rest = Math.min(WORDS_A_STOP, words);
  const stops = Math.min(panels.length, Math.floor((words - rest) / WORDS_A_STOP));
  if (stops < 1 || word < rest) return null;
  const stop = Math.min(stops - 1, Math.floor(((word - rest) / (words - rest)) * stops));
  const cut = (i: number) => Math.round((i * panels.length) / stops);
  const box = union(panels.slice(cut(stop), cut(stop + 1)).map((p) => p.box));
  return lookAt(box, picture, window, Infinity).scale > whole * 1.25 ? box : null;
}

/** How much is drawn where in a picture, on a coarse grid: 0 is white paper, 1 is full ink */
export interface Ink {
  cols: number;
  rows: number;
  at: Float32Array | number[];
  /** Where something is drawn that a label would hide: 1 at lines and letters, less on even colour */
  busy: Float32Array | number[];
}

function inkUnder(rect: Rect, picture: Size, view: View, ink: Ink | null): number {
  if (!ink) return 0;
  const col = (x: number) => ((x - view.x) / view.scale / picture.w) * ink.cols;
  const row = (y: number) => ((y - view.y) / view.scale / picture.h) * ink.rows;
  let sum = 0;
  let cells = 0;
  for (let r = Math.floor(row(rect.y)); r <= row(rect.y + rect.h); r++)
    for (let c = Math.floor(col(rect.x)); c <= col(rect.x + rect.w); c++) {
      cells++;
      if (r >= 0 && c >= 0 && r < ink.rows && c < ink.cols) sum += ink.busy[r * ink.cols + c];
    }
  return cells ? sum / cells : 0;
}

/** How far a panel's edge may move outward to take in what it cuts through, as a share of the picture */
const MOST_GROWTH = 0.028;

/**
 * Moves the edges of a panel outward to the nearest empty line, so that no number on an axis is cut in half.
 * An edge stays where it is when it lies on white paper already, or when there is no such line close by.
 */
export function fitToInk(box: Box, ink: Ink | null, others: Box[]): Box {
  if (!ink) return box;
  let [left, top, right, bottom] = [box[0], box[1], box[0] + box[2], box[1] + box[3]];
  const isEmpty = (upright: boolean, at: number): boolean => {
    const [size, from, to] = upright ? [ink.cols, Math.floor(top * ink.rows), Math.ceil(bottom * ink.rows)] : [ink.rows, Math.floor(left * ink.cols), Math.ceil(right * ink.cols)];
    if (at < 0 || at >= size) return true;
    for (let i = Math.max(0, from); i < Math.min(upright ? ink.rows : ink.cols, to); i++) if (ink.at[upright ? i * ink.cols + at : at * ink.cols + i] > 0.25) return false;
    return true;
  };
  const isFree = (x: number, y: number) => !others.some((o) => x > o[0] && x < o[0] + o[2] && y > o[1] && y < o[1] + o[3]);
  /** The first empty line outward of `edge`, or `edge` itself */
  const move = (edge: number, step: 1 | -1, upright: boolean): number => {
    const size = upright ? ink.cols : ink.rows;
    const start = step > 0 ? Math.min(size - 1, Math.ceil(edge * size) - 1) : Math.floor(edge * size);
    for (let at = start; Math.abs(at - start) <= MOST_GROWTH * size; at += step) {
      if (!isEmpty(upright, at)) continue;
      return at === start ? edge : Math.max(0, Math.min(1, (at + (step > 0 ? 1 : 0)) / size));
    }
    return edge;
  };
  const middle = [(left + right) / 2, (top + bottom) / 2];
  const grown = [move(left, -1, true), move(top, -1, false), move(right, 1, true), move(bottom, 1, false)];
  if (isFree(grown[0], middle[1])) left = grown[0];
  if (isFree(middle[0], grown[1])) top = grown[1];
  if (isFree(grown[2], middle[1])) right = grown[2];
  if (isFree(middle[0], grown[3])) bottom = grown[3];
  return [left, top, right - left, bottom - top];
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Whether the line from the middle of one box to the middle of another runs through a third */
function crosses(from: Rect, to: Rect, box: Rect): boolean {
  const [x, y] = [from.x + from.w / 2, from.y + from.h / 2];
  const [dx, dy] = [to.x + to.w / 2 - x, to.y + to.h / 2 - y];
  for (let t = 0.05; t < 1; t += 0.05) if (x + dx * t > box.x && x + dx * t < box.x + box.w && y + dy * t > box.y && y + dy * t < box.y + box.h) return true;
  return false;
}

/** Directions from a ring in which its label may stand */
const AROUND = [
  [0, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0.7, -0.7],
  [-0.7, -0.7],
  [0.7, 0.7],
  [-0.7, 0.7],
];

/** Finds the place for a label near a ring: inside the window, on empty paper, and clear of `taken`. */
export function placeLabel(ring: Rect, label: Size, em: number, window: Size, picture: Size, view: View, ink: Ink | null, taken: Rect[]): Rect {
  let best: Rect = { x: 0, y: 0, ...label };
  let least = Infinity;
  for (const [dx, dy] of AROUND)
    for (const gap of [0.7, 2.2, 4.2, 7]) {
      const x = ring.x + ring.w / 2 + dx * (ring.w / 2 + gap * em) + ((dx - 1) / 2) * label.w;
      const y = ring.y + ring.h / 2 + dy * (ring.h / 2 + gap * em) + ((dy - 1) / 2) * label.h;
      const place = { x: Math.max(0, Math.min(window.w - label.w, x)), y: Math.max(0, Math.min(window.h - label.h, y)), ...label };
      const area = label.w * label.h;
      const covered = overlap(place, ring) / Math.min(area, ring.w * ring.h) + taken.reduce((sum, t) => sum + overlap(place, t), 0) / area;
      const crossed = taken.filter((t) => t !== ring && crosses(ring, place, t)).length;
      const cost = covered * 6 + crossed * 1.5 + inkUnder(place, picture, view, ink) * 11 + gap * 0.07 + (Math.abs(place.x - x) + Math.abs(place.y - y)) / (6 * em);
      if (cost < least) [least, best] = [cost, place];
    }
  return best;
}
