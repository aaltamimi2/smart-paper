import type { FilmScene } from '../../../types/film.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** upright: a phone held as usual. low: a phone on its side. wide: a computer or a film. */
export type Shape = 'upright' | 'low' | 'wide';

export interface StageLayout {
  shape: Shape;
  /** The size of ordinary text, in pixels. Everything on the stage is measured in it. */
  em: number;
  rail: Rect;
  /** All the room between the rail and the captions */
  main: Rect;
  /** Where the words about a figure or numbers stand, */
  side: Rect;
  /** and the figure or the numbers themselves */
  window: Rect;
  /** Under the window, the name of the panel in focus. Only upright; elsewhere it stands at the side. */
  under: Rect | null;
  /** What is kept from earlier scenes */
  dock: Rect;
  caption: Rect;
  captionSize: number;
  chip: { x: number; y: number };
}

const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** Divides the stage. `docked` is the kind of scene that is kept small beside a figure or numbers, if any. */
export function layoutStage(width: number, height: number, docked: FilmScene['kind'] | null, captions: boolean): StageLayout {
  if (width < height * 1.15) return upright(width, height, docked, captions);
  const hasDock = Boolean(docked);
  const isLow = height < 480;
  const em = isLow ? clamp(12.5, height / 26, 16) : clamp(14, Math.min(width / 1280, height / 720) * 16, 48);
  const margin = isLow ? 1.2 * em : clamp(1.6 * em, width * 0.032, 4 * em);
  const rail = { x: margin, y: isLow ? 0.6 * em : 1.1 * em, w: width - margin * 2, h: isLow ? 1.5 * em : 2 * em };
  const captionSize = isLow ? 1.16 * em : 1.3 * em;
  const captionHeight = captionSize * 2.8;
  const bottom = height - (isLow ? 0.7 * em : 1.7 * em);
  const captionWidth = Math.min(width - margin * 2 - (isLow ? 17 : 24) * em, captionSize * 33);
  const caption = { x: (width - captionWidth) / 2, y: bottom - captionHeight, w: captionWidth, h: captionHeight };
  const top = rail.y + rail.h + (isLow ? 0.8 : 1.5) * em;
  const end = captions ? caption.y - (isLow ? 0.7 : 1.4) * em : bottom - 2.4 * em;
  const main = { x: margin, y: top, w: width - margin * 2, h: end - top };
  const sideWidth = isLow ? clamp(11 * em, main.w * 0.25, 15 * em) : clamp(15 * em, main.w * 0.24, 21 * em);
  const gap = isLow ? 1.4 * em : 2.6 * em;
  const side = { x: main.x, y: main.y, w: sideWidth, h: main.h };
  const dockHeight = main.h * (isLow ? 0.34 : 0.32);
  return {
    shape: isLow ? 'low' : 'wide',
    em,
    rail,
    main,
    side: hasDock ? { ...side, h: main.h - dockHeight - em } : side,
    window: { x: main.x + sideWidth + gap, y: main.y, w: main.w - sideWidth - gap, h: main.h },
    under: null,
    dock: { x: main.x, y: main.y + main.h - dockHeight, w: sideWidth, h: dockHeight },
    caption,
    captionSize,
    chip: { x: margin, y: bottom },
  };
}

function upright(width: number, height: number, docked: FilmScene['kind'] | null, captions: boolean): StageLayout {
  const em = clamp(13.5, Math.min(width / 24.4, height / 42), 28);
  const margin = clamp(14, width * 0.042, 3 * em);
  const rail = { x: margin, y: 0.8 * em, w: width - margin * 2, h: 2.1 * em };
  const captionSize = 1.18 * em;
  const captionHeight = captionSize * 2.8;
  const bottom = height - 0.9 * em;
  const caption = { x: margin, y: bottom - captionHeight, w: width - margin * 2, h: captionHeight };
  const chipLine = captions ? caption.y - 0.7 * em : bottom;
  const top = rail.y + rail.h + 1.1 * em;
  const main = { x: margin, y: top, w: width - margin * 2, h: chipLine - 2.6 * em - top };
  const side = { x: margin, y: top, w: main.w, h: 3.4 * em };
  const dock = { x: margin, y: side.y + side.h + 0.5 * em, w: main.w, h: docked === 'figure' ? height * 0.17 : (docked === 'board' ? 2 : docked === 'equation' ? 4 : 0) * em };
  const under = { x: margin, y: main.y + main.h - 2 * em, w: main.w, h: 2 * em };
  const windowTop = dock.y + (docked ? dock.h + 0.8 * em : 0.2 * em);
  return {
    shape: 'upright',
    em,
    rail,
    main,
    side,
    window: { x: margin, y: windowTop, w: main.w, h: under.y - 0.7 * em - windowTop },
    under,
    dock,
    caption,
    captionSize,
    chip: { x: margin, y: chipLine },
  };
}

/** How to move and shrink something that stands at `from` so that it fits into `to`, kept to its upper left. */
export function moveTo(from: Rect, to: Rect, origin: Rect, center = false): string {
  const scale = Math.min(to.w / from.w, to.h / from.h);
  const dx = center ? (to.w - from.w * scale) / 2 : 0;
  const dy = center ? (to.h - from.h * scale) / 2 : 0;
  return `translate(${(to.x + dx - origin.x - (from.x - origin.x) * scale).toFixed(2)}px, ${(to.y + dy - origin.y - (from.y - origin.y) * scale).toFixed(2)}px) scale(${scale.toFixed(4)})`;
}

const ENDS_CLAUSE = /[,;:.?!—]["”’)\]]*$/;

/** Cuts what is said into captions of at most `most` letters each, where possible at a comma or a full stop. */
export function captionLines(words: string[], most: number): [number, number][] {
  const lines: [number, number][] = [];
  const lengthOf = (from: number, to: number) => words.slice(from, to).join(' ').length;
  let from = 0;
  while (from < words.length) {
    let to = from + 1;
    while (to < words.length && lengthOf(from, to + 1) <= most) to++;
    if (to < words.length) {
      let end = to;
      while (end > from + 1 && !(ENDS_CLAUSE.test(words[end - 1]) && lengthOf(from, end) > most * 0.45)) end--;
      if (end > from + 1) to = end;
      // A few words left over read better shared between two captions
      else if (lengthOf(to, words.length) < most * 0.3) while (to > from + 1 && lengthOf(from, to) > lengthOf(to, words.length)) to--;
    }
    lines.push([from, to]);
    from = to;
  }
  return lines;
}
