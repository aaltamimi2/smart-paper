import type { NoteSpot, PaperDocument, PaperSegment } from '../../types/paper';
import { buildReaderBlocks, type ReaderBlock } from '../reader/document.ts';
import { shownText } from '../reader/notes.ts';
import { spokenWords, tokenizeDisplay, type DisplayToken } from '../reader/wordMap.ts';
import type { Address, Moves, Run } from './moves.ts';

interface Word {
  /** Empty for a sign alone, such as a dash */
  text: string;
  at: Address;
  word: number;
  /** A displayed equation counts as one word */
  isEquation?: boolean;
}

const plain = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const plainMath = (latex: string) => latex.replace(/\\(?:mathrm|mathbf|text|left|right|displaystyle|,|;|!|quad)(?![a-zA-Z])|[\s{}]/g, '');
const wordOf = (token: DisplayToken) => token.parts.map((p) => (p.math ? plainMath(p.text) : plain(p.text))).join('');

const isFloat = (s: PaperSegment) => s.type === 'figure' || s.type === 'table';

/** Compares two texts of one paper. `from` is the edition of the old one. */
export function findMoves(old: PaperDocument, now: PaperDocument, from: number): Moves {
  const [oldBlocks, newBlocks] = [buildReaderBlocks(old), buildReaderBlocks(now)];
  const [oldShown, newShown] = [shownWords(oldBlocks), shownWords(newBlocks)];
  const [oldSaid, newSaid] = [saidWords(old), saidWords(now)];
  const pairs = pairWords(oldShown, newShown);
  const passages = pairPassages(old, now, pairs, oldShown, newShown);
  for (const [i, j] of passages.entries()) {
    if (j === null || old.segments[i].type !== 'equation' || now.segments[j].type !== 'equation') continue;
    const [a, b] = [oldShown.findIndex((w) => w.at === i), newShown.findIndex((w) => w.at === j)];
    if (pairs[a] < 0) pairs[a] = b;
  }
  const isNear = nearShown(pairs, oldShown, newShown);
  const saidPairs = pairWords(oldSaid, newSaid, (i, j) => isNear(oldSaid[i].at as number, newSaid[j].at as number));
  const lastSaid = (words: Word[]): NoteSpot => {
    const last = words[words.length - 1];
    return last ? [last.at as number, last.word] : [0, 0];
  };
  return {
    from,
    shown: runsOf(pairs, oldShown, newShown),
    spoken: runsOf(saidPairs, oldSaid, newSaid),
    passages,
    sizes: { old: sizesOf(oldShown), new: sizesOf(newShown) },
    floats: { old: floatsOf(old), new: floatsOf(now) },
    ends: { old: lastSaid(oldSaid), new: lastSaid(newSaid) },
    blocks: moveBlocks(oldBlocks, newBlocks, pairs, oldShown, newShown),
    sections: sectionsOf(old, oldBlocks),
  };
}

const floatsOf = (paper: PaperDocument) => paper.segments.flatMap((s, i) => (isFloat(s) ? [i] : []));

const addressesOf = (block: ReaderBlock): Address[] =>
  block.kind === 'unread' ? [block.key] : block.kind === 'paragraph' ? block.segments.map((s) => s.index) : [block.placed.index];

function shownWords(blocks: ReaderBlock[]): Word[] {
  const words: Word[] = [];
  const add = (at: Address, text: string) => {
    tokenizeDisplay(text).forEach((token, word) => words.push({ text: wordOf(token), at, word }));
  };
  for (const block of blocks) {
    if (block.kind === 'unread') add(block.key, block.block.text);
    else if (block.kind === 'paragraph') for (const { segment, index } of block.segments) add(index, shownText(segment));
    else if (block.kind === 'equation') {
      const { segment, index } = block.placed;
      const text = segment.latex ? plainMath(segment.latex) : `equation ${segment.equationLabel ?? ''}`;
      words.push({ text, at: index, word: 0, isEquation: true });
    } else add(block.placed.index, shownText(block.placed.segment));
  }
  return words;
}

const saidWords = (paper: PaperDocument): Word[] =>
  paper.segments.flatMap((s, at) => spokenWords(s.spokenText).map((w, word) => ({ text: plain(w), at, word })));

function sizesOf(words: Word[]): Record<string, number> {
  const sizes: Record<string, number> = {};
  for (const { at } of words) sizes[at] = (sizes[at] ?? 0) + 1;
  return sizes;
}

function sectionsOf(paper: PaperDocument, blocks: ReaderBlock[]): Record<string, string> {
  const sections: Record<string, string> = {};
  let title = '';
  for (const block of blocks) {
    if (block.kind === 'unread' && block.block.kind === 'heading') title = block.block.text;
    for (const at of addressesOf(block)) {
      if (typeof at === 'number') title = paper.segments[at].chapterTitle || title;
      sections[at] = title;
    }
  }
  return sections;
}

/* --------------------------------------------------------------- Words */

/** Words in a row that make a place certain, when both texts have them only once */
const ANCHORS = [6, 4, 3];
/** Longer stretches without a common word are left alone, since comparing them takes too long */
const MOST_COMPARED = 1500;

/**
 * For each word of `a` the same one in `b`, or -1. Parts of the text can have changed places. `fits` rules out pairs
 * whose words are equal by chance.
 */
export function pairWords(a: Pick<Word, 'text' | 'isEquation'>[], b: Pick<Word, 'text' | 'isEquation'>[], fits: (i: number, j: number) => boolean = () => true): number[] {
  const pairs = new Array<number>(a.length).fill(-1);
  const back = new Array<number>(b.length).fill(-1);
  const pair = (i: number, j: number) => {
    pairs[i] = j;
    back[j] = i;
  };
  const isFree = (i: number, j: number) => i >= 0 && j >= 0 && i < a.length && j < b.length && pairs[i] < 0 && back[j] < 0;

  for (const length of ANCHORS) {
    const inB = onlyOnce(b, back, length);
    for (const [words, i] of onlyOnce(a, pairs, length)) {
      const j = inB.get(words);
      if (i < 0 || j === undefined || j < 0 || !fits(i, j)) continue;
      let [x, y] = [i, j];
      for (let n = 0; n < length; n++) if (isFree(i + n, j + n)) pair(i + n, j + n);
      [x, y] = [i - 1, j - 1];
      while (isFree(x, y) && a[x].text === b[y].text) pair(x--, y--);
      [x, y] = [i + length, j + length];
      while (isFree(x, y) && a[x].text === b[y].text) pair(x++, y++);
    }
  }

  // What lies between two pairs that follow each other in both texts
  for (let i = 0; i <= a.length; ) {
    if (i < a.length && pairs[i] >= 0) {
      i += 1;
      continue;
    }
    let end = i;
    while (end < a.length && pairs[end] < 0) end += 1;
    const from = i === 0 ? 0 : pairs[i - 1] + 1;
    let to = from;
    while (to < b.length && back[to] < 0) to += 1;
    if (end === a.length ? to === b.length : pairs[end] === to) fillGap(a, b, i, end, from, to, pair);
    i = end + 1;
  }

  // The old text had it twice, as when lines of two columns were mixed up. Both are where it is now.
  const [length] = ANCHORS;
  const inB = onlyOnce(b, [], length);
  for (let i = 0; i + length <= a.length; i++) {
    const row = a.slice(i, i + length);
    const j = row.every((_, n) => pairs[i + n] < 0) ? (inB.get(rowOf(row)) ?? -1) : -1;
    if (j < 0 || !fits(i, j)) continue;
    for (let n = 0; i + n < a.length && j + n < b.length && pairs[i + n] < 0 && a[i + n].text === b[j + n].text; n++) pairs[i + n] = j + n;
  }
  return pairs;
}

/** Passages that a passage read aloud can be away from where the page shows its words */
const NEAR = 2;

/**
 * Whether an old passage's words can be read aloud in a new one, going by where the page shows them. Equations sound
 * alike all over a paper ("This equation is shown on screen."), so what is heard alone doesn't tell them apart.
 */
function nearShown(pairs: number[], a: Word[], b: Word[]): (from: number, to: number) => boolean {
  const places = new Map<number, Set<number>>();
  pairs.forEach((j, i) => {
    const [from, to] = [a[i].at, j < 0 ? '' : b[j].at];
    if (typeof from === 'number' && typeof to === 'number') places.set(from, (places.get(from) ?? new Set()).add(to));
  });
  const known = [...places.keys()].sort((x, y) => x - y);
  return (from, to) => {
    const own = places.get(from);
    if (own) return [...own].some((at) => Math.abs(at - to) <= NEAR);
    // None of its words are shown any more: it belongs between the passages around it
    const next = known.findIndex((at) => at > from);
    const around = [known[next < 0 ? known.length - 1 : next - 1], known[next]].flatMap((at) => [...(places.get(at) ?? [])]);
    return !around.length || (to >= Math.min(...around) - NEAR && to <= Math.max(...around) + NEAR);
  };
}

const rowOf = (words: Pick<Word, 'text'>[]) => words.map((w) => w.text).join(' ');

/** Rows of `length` words that no other row equals, with their start. -1 for those that come twice. */
function onlyOnce(words: Pick<Word, 'text'>[], pairs: number[], length: number): Map<string, number> {
  const found = new Map<string, number>();
  for (let i = 0; i + length <= words.length; i++) {
    const row = words.slice(i, i + length);
    if (!row.every((w, n) => w.text && !(pairs[i + n] >= 0))) continue;
    const key = rowOf(row);
    found.set(key, found.has(key) ? -1 : i);
  }
  return found;
}

type Pair = (i: number, j: number) => void;

function fillGap(a: Pick<Word, 'text' | 'isEquation'>[], b: Pick<Word, 'text' | 'isEquation'>[], a0: number, a1: number, b0: number, b1: number, pair: Pair) {
  const [n, m] = [a1 - a0, b1 - b0];
  if (!n || !m || n > MOST_COMPARED || m > MOST_COMPARED) return;
  const width = m + 1;
  const best = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const { text } = a[a0 + i];
      best[i * width + j] = text && text === b[b0 + j].text ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  let [i, j, fromA, fromB] = [0, 0, 0, 0];
  const between = () => fillRest(a, b, a0 + fromA, a0 + i, b0 + fromB, b0 + j, pair);
  // Alone in a long gap a common word such as "the" says nothing
  const isTelling = best[0] >= Math.min(n, m) * 0.25;
  while (isTelling && i < n && j < m && best[i * width + j]) {
    const { text } = a[a0 + i];
    if (text && text === b[b0 + j].text) {
      between();
      pair(a0 + i, b0 + j);
      [i, j] = [i + 1, j + 1];
      [fromA, fromB] = [i, j];
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i += 1;
    else j += 1;
  }
  [i, j] = [n, m];
  between();
}

/** Words that differ, between two that are equal: joined, taken apart, or read differently one by one. */
function fillRest(a: Pick<Word, 'text' | 'isEquation'>[], b: Pick<Word, 'text' | 'isEquation'>[], a0: number, a1: number, b0: number, b1: number, pair: Pair) {
  const [mine, theirs] = [a.slice(a0, a1), b.slice(b0, b1)];
  if (!mine.length || !theirs.length) return;
  const joined = mine.map((w) => w.text).join('');
  if (joined && joined === theirs.map((w) => w.text).join('')) {
    let at = 0;
    mine.forEach(({ text }, i) => {
      let left = at;
      const j = theirs.findIndex((w) => (left -= w.text.length) < 0);
      if (j >= 0) pair(a0 + i, b0 + j);
      at += text.length;
    });
    return;
  }
  const equations = (words: typeof mine) => words.flatMap((w, i) => (w.isEquation ? [i] : []));
  const [ours, others] = [equations(mine), equations(theirs)];
  if (mine.length === theirs.length && mine.length <= 4 && mine.every((w, i) => Boolean(w.isEquation) === Boolean(theirs[i].isEquation))) {
    mine.forEach((_, i) => pair(a0 + i, b0 + i));
  } else if (ours.length && ours.length === others.length) ours.forEach((i, k) => pair(a0 + i, b0 + others[k]));
}

function runsOf(pairs: number[], a: Word[], b: Word[]): Run[] {
  const runs: Run[] = [];
  pairs.forEach((j, i) => {
    if (j < 0) return;
    const [mine, theirs, last] = [a[i], b[j], runs[runs.length - 1]];
    const follows =
      last && last[0] === mine.at && last[2] === theirs.at && last[1] + last[4] === mine.word && last[3] + last[4] === theirs.word;
    if (follows) last[4] += 1;
    else runs.push([mine.at, mine.word, theirs.at, theirs.word, 1]);
  });
  return runs;
}

/* --------------------------------------------------------------- Passages and blocks */

function pairPassages(old: PaperDocument, now: PaperDocument, pairs: number[], a: Word[], b: Word[]): (number | null)[] {
  const shared = new Map<number, Map<number, number>>();
  pairs.forEach((j, i) => {
    const [from, to] = [a[i].at, j < 0 ? '' : b[j].at];
    if (typeof from !== 'number' || typeof to !== 'number') return;
    const counts = shared.get(from) ?? new Map<number, number>();
    shared.set(from, counts.set(to, (counts.get(to) ?? 0) + 1));
  });
  const labelled = (paper: PaperDocument) => {
    const found = new Map<string, number>();
    paper.segments.forEach((s, i) => {
      const label = plain((s.type === 'equation' ? s.equationLabel : s.figureLabel) ?? '');
      if (!label || s.type === 'prose' || s.type === 'heading') return;
      const key = `${s.type} ${label}`;
      found.set(key, found.has(key) ? -1 : i);
    });
    return found;
  };
  const byLabel = labelled(now);
  const labels = new Map([...labelled(old)].flatMap(([key, i]) => (i >= 0 && (byLabel.get(key) ?? -1) >= 0 ? [[i, byLabel.get(key)!]] : [])));
  return old.segments.map((segment, i) => {
    const most = [...(shared.get(i) ?? [])].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (segment.type === 'prose' || segment.type === 'heading') return most ?? null;
    // Captions and equations can be read differently, while their number stays
    if (most !== undefined && now.segments[most].type === segment.type) return most;
    return labels.get(i) ?? most ?? null;
  });
}

function moveBlocks(oldBlocks: ReaderBlock[], newBlocks: ReaderBlock[], pairs: number[], a: Word[], b: Word[]): Moves['blocks'] {
  /** For every word, its block and how far down that block it is */
  const within = (blocks: ReaderBlock[], words: Word[]) => {
    const blockOf = new Map(blocks.flatMap((block) => addressesOf(block).map((at) => [at, block.key] as const)));
    const keys = words.map((w) => blockOf.get(w.at)!);
    const sizes = new Map<string, number>();
    for (const key of keys) sizes.set(key, (sizes.get(key) ?? 0) + 1);
    const seen = new Map<string, number>();
    return keys.map((key) => {
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      return { key, down: n / sizes.get(key)! };
    });
  };
  const [mine, theirs] = [within(oldBlocks, a), within(newBlocks, b)];
  const found = new Map<string, [from: number, to: number][]>();
  pairs.forEach((j, i) => {
    if (j >= 0) found.set(mine[i].key, [...(found.get(mine[i].key) ?? []), [i, j]]);
  });
  const blocks: Moves['blocks'] = {};
  const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
  for (const [key, words] of found) {
    const target = theirs[words[0][1]].key;
    const inTarget = words.filter(([, j]) => theirs[j].key === target);
    const [[i0, j0], [i1, j1]] = [inTarget[0], inTarget[inTarget.length - 1]];
    const [from, to] = [mine[i0].down, mine[i1].down];
    const [start, end] = [theirs[j0].down, theirs[j1].down];
    const slope = to > from ? (end - start) / (to - from) : 1;
    blocks[key] = [target, clamp(start - from * slope), clamp(end + (1 - to) * slope)];
  }
  return blocks;
}
