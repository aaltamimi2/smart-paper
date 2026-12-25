import type { NotePlace, NoteSpot, ReadingPosition } from '../../types/paper';

/**
 * Where everything in a paper went when it was read again: the words that both texts have, and what stood where.
 * The browser works it out from the two texts (see match.ts). The library moves the reading spot, notes and
 * questions with it, and keeps it for devices that still show the old text and send a place in it later.
 */
export interface Moves {
  /** The edition of the old text. The new one is the next. */
  from: number;
  /** Equal words as the page shows them */
  shown: Run[];
  /** Equal words as they are read aloud */
  spoken: Run[];
  /** For every old passage the new one that has most of it, or null */
  passages: (number | null)[];
  /** How many words of the page each passage and unread block has */
  sizes: { old: Record<string, number>; new: Record<string, number> };
  /** Figures and tables, by number. They can stand between two halves of a sentence. */
  floats: { old: number[]; new: number[] };
  /** The last word read aloud in each text */
  ends: { old: NoteSpot; new: NoteSpot };
  /** For the key of an old block, the new block, and how far down it the old one's start and end are */
  blocks: Record<string, [key: string, start: number, end: number]>;
  /** The section that each old passage and unread block was in */
  sections: Record<string, string>;
}

/** A passage's number, or the key of a block that isn't read aloud */
export type Address = number | string;
/** `count` equal words in a row: where they start in the old text, and where in the new one */
export type Run = [at: Address, word: number, newAt: Address, newWord: number, count: number];

/** This share of a note's words has to stand together in the new text. Fewer could be another place. */
const ENOUGH = 0.6;
/** Words that may have come in between two of them */
const MOST_BETWEEN = 12;

export interface Mover {
  /** The new passage for an old one, or else the one nearest to where it stood */
  passage: (index: number) => number;
  /** The new place of words read aloud. `exact` is false when those very words are gone. */
  spot: (index: number, word: number) => { segmentIndex: number; word: number; exact: boolean };
  position: (position: ReadingPosition) => ReadingPosition;
  /** The new place of highlighted words, or null when it isn't certain */
  place: (place: NotePlace) => NotePlace | null;
  /** The new name of a place in a source: a passage's number or a block's key as text. Null when it is gone. */
  source: (at: string) => string | null;
  /** The section an old place was in */
  sectionOf: (place: NotePlace) => string;
}

export function mover(moves: Moves): Mover {
  const { passages, sizes, ends } = moves;
  const shown = byAddress(moves.shown);
  const taken = new Set<string>();
  for (const [, , at, word, count] of moves.shown) for (let i = 0; i < count; i++) taken.add(`${at} ${word + i}`);
  const spoken = moves.spoken.filter((r): r is [number, number, number, number, number] => typeof r[0] === 'number');
  const oldFloats = new Set(moves.floats.old);
  const newFloats = new Set(moves.floats.new);

  const spot: Mover['spot'] = (index, word) => {
    const found = (segmentIndex: number, w: number, exact: boolean) => ({ segmentIndex, word: w, exact });
    if (index === 0 && word === 0) return found(0, 0, true);
    if (index > ends.old[0] || (index === ends.old[0] && word >= ends.old[1])) return found(...ends.new, true);
    let before: (typeof spoken)[number] | undefined;
    for (const run of spoken) {
      if (run[0] > index || (run[0] === index && run[1] > word)) break;
      before = run;
    }
    if (before && before[0] === index && word < before[1] + before[4]) return found(before[2], before[3] + word - before[1], true);
    const same = passages[index] ?? null;
    if (same !== null && before?.[0] !== index) return found(same, 0, word === 0);
    // Rather a few words twice than any left out
    if (before) return found(before[2], before[3] + before[4] - 1, false);
    return found(0, 0, false);
  };

  const passage: Mover['passage'] = (index) => passages[index] ?? spot(index, 0).segmentIndex;

  const place: Mover['place'] = (old) => placeAmong(old, false) ?? placeAmong(old, true) ?? placeBetween(old);

  /** Looks for a place in the text around figures and tables, or in their captions. */
  const placeAmong = (old: NotePlace, inCaptions: boolean): NotePlace | null => {
    const skips = (at: Address) => typeof at === 'number' && newFloats.has(at) !== inCaptions;
    const words: { spot: [Address, number]; order: number }[] = [];
    let size = 0;
    const add = (at: Address, first: number, last: number) => {
      for (let w = first; w <= last; w++) {
        const run = shown.get(at)?.find((r) => w >= r[1] && w < r[1] + r[4]);
        if (run && !skips(run[2])) words.push({ spot: [run[2], run[3] + w - run[1]], order: size });
        size += 1;
      }
    };
    if ('block' in old) add(old.block, 0, (sizes.old[old.block] ?? 0) - 1);
    else {
      const [[first, start], [last, end]] = [old.from, old.to];
      for (let i = first; i <= last; i++) {
        if (i !== first && i !== last && oldFloats.has(i)) continue;
        add(i, i === first ? start : 0, Math.min((sizes.old[i] ?? 0) - 1, i === last ? end : Infinity));
      }
    }

    // The words can have come apart, as when a figure's letters stood among them. The largest group counts.
    const line = lineOf(sizes.new, skips);
    const sorted = words.map((w) => ({ ...w, at: line(w.spot) })).sort((a, b) => a.at - b.at);
    let best: typeof sorted = [];
    for (let i = 0; i < sorted.length; ) {
      let end = i + 1;
      while (end < sorted.length && sorted[end].at - sorted[end - 1].at <= MOST_BETWEEN) end += 1;
      if (end - i > best.length) best = sorted.slice(i, end);
      i = end;
    }
    if (!size || best.length < size * ENOUGH) return null;
    const [first, last] = [best[0], best[best.length - 1]];
    if (last.at - first.at + 1 > size * 1.5 + 4) return null;
    if (!isSpot(first.spot)) return { block: first.spot[0] as string };
    if (!isSpot(last.spot)) return null;
    // Words at either end that read differently now, up to those that belong to something else
    const reach = ([at, word]: NoteSpot, by: number, step: 1 | -1): NoteSpot => {
      let to = word;
      for (let left = by; left > 0 && to + step >= 0 && to + step < (sizes.new[at] ?? 0) && !taken.has(`${at} ${to + step}`); left--) to += step;
      return [at, to];
    };
    const orders = best.map((w) => w.order);
    return {
      from: reach(first.spot, orders.reduce((a, b) => Math.min(a, b)), -1),
      to: reach(last.spot, size - 1 - orders.reduce((a, b) => Math.max(a, b)), 1),
    };
  };

  /** The next word of the text around figures and tables, in either direction */
  const beside = ([at, word]: NoteSpot, step: 1 | -1, among: Record<string, number>, floats: Set<number>): NoteSpot | null => {
    if (word + step >= 0 && word + step < (among[at] ?? 0)) return [at, word + step];
    for (let i = at + step; i >= 0 && i < last(among); i += step) if (among[i] && !floats.has(i)) return [i, step > 0 ? 0 : among[i] - 1];
    return null;
  };

  /** Where the words read very differently now, as in a formula, those right before and after them tell the place. */
  const placeBetween = (old: NotePlace): NotePlace | null => {
    if ('block' in old || oldFloats.has(old.from[0])) return null;
    const moved = (spot: NoteSpot | null): NoteSpot | null => {
      const run = spot && shown.get(spot[0])?.find((r) => spot[1] >= r[1] && spot[1] < r[1] + r[4]);
      return run && typeof run[2] === 'number' ? [run[2], run[3] + spot[1] - run[1]] : null;
    };
    const before = moved(beside(old.from, -1, sizes.old, oldFloats));
    const after = moved(beside(old.to, 1, sizes.old, oldFloats));
    const from = before && beside(before, 1, sizes.new, newFloats);
    const to = after && beside(after, -1, sizes.new, newFloats);
    if (!from || !to) return null;
    const count = (words: Record<string, number>, floats: Set<number>, a: NoteSpot, b: NoteSpot) => {
      const line = lineOf(words, (at) => floats.has(at as number));
      return line(b) - line(a) + 1;
    };
    const [then, now] = [count(sizes.old, oldFloats, old.from, old.to), count(sizes.new, newFloats, from, to)];
    return now >= then * 0.3 && now <= then * 2.5 + 6 && now > 0 ? { from, to } : null;
  };

  return {
    passage,
    spot,
    place,
    position: ({ segmentIndex, word, at, page, leftAt }) => {
      const here = spot(segmentIndex, word);
      const block = page && moves.blocks[page.block];
      const left = leftAt && spot(leftAt.segmentIndex, leftAt.word);
      return {
        segmentIndex: here.segmentIndex,
        word: here.word,
        at,
        edition: moves.from + 1,
        ...(page && block && { page: { block: block[0], offset: page.offset > 1 ? page.offset : block[1] + page.offset * (block[2] - block[1]) } }),
        ...(leftAt && left && { leftAt: { ...leftAt, segmentIndex: left.segmentIndex, word: left.word } }),
      };
    },
    source: (at) => {
      if (/^\d+$/.test(at)) {
        const now = passages[Number(at)] ?? null;
        return now === null ? null : String(now);
      }
      const now = place({ block: at });
      return !now ? null : 'block' in now ? now.block : String(now.from[0]);
    },
    sectionOf: (old) => moves.sections['from' in old ? old.from[0] : old.block] ?? '',
  };
}

/** One more than the highest number of a passage */
const last = (sizes: Record<string, number>) => Object.keys(sizes).reduce((most, key) => Math.max(most, Number(key) + 1 || 0), 0);

const isSpot = (spot: [Address, number]): spot is NoteSpot => typeof spot[0] === 'number';

function byAddress(runs: Run[]): Map<Address, Run[]> {
  const map = new Map<Address, Run[]>();
  for (const run of runs) map.set(run[0], [...(map.get(run[0]) ?? []), run]);
  return map;
}

/** Puts the words of the new text on one line. Blocks that aren't read aloud are far from everything else. */
function lineOf(sizes: Record<string, number>, skips: (at: Address) => boolean): (spot: [Address, number]) => number {
  const starts = new Map<Address, number>();
  let next = 0;
  let far = 1e7;
  for (const [key, size] of Object.entries(sizes)) {
    const at = /^\d+$/.test(key) ? Number(key) : key;
    if (typeof at === 'string') starts.set(at, (far += 1e5));
    else {
      starts.set(at, next);
      if (!skips(at)) next += size;
    }
  }
  return ([at, word]) => (starts.get(at) ?? 0) + word;
}

/** One move after another, for a place from a text that has been read again more than once since */
export function through(movers: Mover[]): Mover {
  if (movers.length === 1) return movers[0];
  const all = <T>(move: (m: Mover, value: T) => T | null, value: T): T | null =>
    movers.reduce<T | null>((now, m) => (now === null ? null : move(m, now)), value);
  return {
    passage: (index) => movers.reduce((now, m) => m.passage(now), index),
    spot: (index, word) =>
      movers.reduce<ReturnType<Mover['spot']>>(
        (now, m) => {
          const next = m.spot(now.segmentIndex, now.word);
          return { ...next, exact: now.exact && next.exact };
        },
        { segmentIndex: index, word, exact: true }
      ),
    position: (position) => movers.reduce((now, m) => m.position(now), position),
    place: (place) => all<NotePlace>((m, p) => m.place(p), place),
    source: (at) => all<string>((m, a) => m.source(a), at),
    sectionOf: (place) => movers[0]?.sectionOf(place) ?? '',
  };
}
