import type { Exchange, NotePlace, NoteSpot, PaperDocument, PaperNote, PaperSegment } from '../../types/paper';
import { readQuestion } from '../question.ts';
import type { LabId } from '../readers/roster.ts';
import { captionText, type ReaderBlock } from './document.ts';
import { mapSpokenToDisplay, spokenWords, tokenizeDisplay, type DisplayToken } from './wordMap.ts';

/** Words `from` up to and including `to` of one passage, in the colour of a highlight. */
export interface Mark {
  id: string;
  /** Whether words were written about it, which stand beside or below it */
  hasWords: boolean;
  /** The AI lab that marked it, in its own colour */
  lab?: LabId;
  from: number;
  to: number;
}

/** The marks of every passage, by its number, and of the blocks that aren't read aloud, by their key. */
export type Marks = Map<number | string, Mark[]>;

export function marksOf(notes: PaperNote[]): Marks {
  const marks: Marks = new Map();
  const add = (key: number | string, mark: Mark) => marks.set(key, [...(marks.get(key) ?? []), mark]);
  // Where marks overlap the last one shows, and that should be the reader's own
  for (const { id, place, note, lab, replyTo } of [...notes.filter((n) => n.lab), ...notes.filter((n) => !n.lab)]) {
    if (!place || replyTo) continue;
    const hasWords = Boolean(note);
    const mark = { id, hasWords, ...(lab && { lab }) };
    if ('block' in place) {
      add(place.block, { ...mark, from: 0, to: Infinity });
      continue;
    }
    const [first, last] = [place.from[0], place.to[0]];
    for (let i = first; i <= last; i++) {
      add(i, { ...mark, from: i === first ? place.from[1] : 0, to: i === last ? place.to[1] : Infinity });
    }
  }
  return marks;
}

/** A passage's words as the page shows them */
export const shownText = (segment: PaperSegment): string =>
  segment.type === 'figure' || segment.type === 'table'
    ? captionText(segment)
    : segment.type === 'equation' && segment.latex
      ? `$${segment.latex}$`
      : segment.displayText;

export const tokenText = (token: DisplayToken) => token.parts.map((p) => (p.math ? `$${p.text}$` : p.text)).join('');

export const MAX_QUOTE = 4000;

/** The words between two places, with their formulas. Of a figure in between, only its caption. */
export function quoteBetween(segments: PaperSegment[], from: NoteSpot, to: NoteSpot): string {
  const quote = segments
    .slice(from[0], to[0] + 1)
    .map((segment, i) => {
      if (segment.type === 'equation') return shownText(segment);
      const start = i === 0 ? from[1] : 0;
      const end = from[0] + i === to[0] ? to[1] + 1 : undefined;
      return tokenizeDisplay(shownText(segment)).slice(start, end).map(tokenText).join(' ');
    })
    .join(' ');
  return quote.length > MAX_QUOTE ? `${quote.slice(0, MAX_QUOTE - 1)}…` : quote;
}

/** The sentence that holds a spoken word, or all of an equation. */
export function sentenceAt(segments: PaperSegment[], index: number, spokenWord: number): { from: NoteSpot; to: NoteSpot } {
  const segment = segments[index];
  if (segment.type === 'equation') return { from: [index, 0], to: [index, 0] };
  const tokens = tokenizeDisplay(shownText(segment));
  const { tokenOf } = mapSpokenToDisplay(spokenWords(segment.spokenText), tokens);
  return sentenceOf(index, tokens, tokenOf[Math.max(0, spokenWord)] ?? 0);
}

/** The sentence that holds a word as the page shows it, or all of an equation. */
export function shownSentenceAt(segments: PaperSegment[], index: number, shownWord: number): { from: NoteSpot; to: NoteSpot } {
  const segment = segments[index];
  if (segment.type === 'equation') return { from: [index, 0], to: [index, 0] };
  return sentenceOf(index, tokenizeDisplay(shownText(segment)), shownWord);
}

function sentenceOf(index: number, tokens: DisplayToken[], at: number): { from: NoteSpot; to: NoteSpot } {
  let from = at;
  while (from > 0 && !tokens[from].startsSentence) from -= 1;
  let to = at;
  while (to + 1 < tokens.length && !tokens[to + 1].startsSentence) to += 1;
  return { from: [index, from], to: [index, to] };
}

/** What a note on the sentence at the voice is about. Take the spot when the reader starts, not when they are done. */
export function noteHere(paper: Pick<PaperDocument, 'segments'>, spot: { segmentIndex: number; wordIndex: number }): { quote: string; place: NotePlace } {
  const place = sentenceAt(paper.segments, spot.segmentIndex, spot.wordIndex);
  return { quote: quoteBetween(paper.segments, place.from, place.to), place };
}

/** Where words stand that begin in a passage, or null when they can't be found there. */
export function placeOfWords(segments: PaperSegment[], index: number, words: string): { from: NoteSpot; to: NoteSpot } | null {
  const own = tokenizeDisplay(shownText(segments[index])).map(tokenText);
  const wanted = words.replace(/…$/, '');
  for (let start = 0; start < own.length; start++) {
    let [at, word, left] = [index, start, wanted];
    let tokens = own;
    while (left.startsWith(tokens[word])) {
      left = left.slice(tokens[word].length).trimStart();
      if (!left) return { from: [index, start], to: [at, word] };
      if (word + 1 < tokens.length) word += 1;
      else if (at + 1 < segments.length) {
        [at, word] = [at + 1, 0];
        tokens = tokenizeDisplay(shownText(segments[at])).map(tokenText);
      } else break;
    }
  }
  return null;
}

/** An answer as a note by the AI, on the words that were asked about or else where the reader was. */
export function answerNote(paper: Pick<PaperDocument, 'segments'>, { question, answer, segmentIndex = 0, sources }: Exchange) {
  const { quote } = readQuestion(question);
  const index = Math.min(segmentIndex, paper.segments.length - 1);
  const place = (quote && placeOfWords(paper.segments, index, quote)) || sentenceAt(paper.segments, index, 0);
  return { quote: quoteBetween(paper.segments, place.from, place.to), place, note: answer, by: 'ai' as const, sources };
}

/** Which passage or block a note is at, as addresses and sources name it */
export const placeKey = (place?: NotePlace): string | undefined =>
  place && ('block' in place ? place.block : String(place.from[0]));

/** Notes in the order of the paper. Those with no place come last, as do those on parts that aren't read. */
export function inPaperOrder<T extends Pick<PaperNote, 'place' | 'createdAt'>>(notes: T[]): T[] {
  const at = ({ place }: T): NoteSpot => (place && 'from' in place ? place.from : [Infinity, 0]);
  return [...notes].sort((a, b) => {
    const [x, y] = [at(a), at(b)];
    return x[0] === y[0] ? x[1] - y[1] || a.createdAt - b.createdAt : x[0] - y[0];
  });
}

/**
 * Finds the first and last word of a selection, given where each word starts and ends in the text and
 * where the selection does. Null when it holds no whole or partial word.
 */
export function wordsBetween(words: { start: number; end: number }[], start: number, end: number): [number, number] | null {
  const first = words.findIndex((w) => w.end > start);
  let last = words.length - 1;
  while (last >= 0 && words[last].start >= end) last -= 1;
  return first >= 0 && last >= first ? [first, last] : null;
}

/** The spoken word where the voice reaches a word on the page */
export function spokenWordAt(segment: PaperSegment, shownWord: number): number {
  if (segment.type === 'equation') return 0;
  const { tokenOf } = mapSpokenToDisplay(spokenWords(segment.spokenText), tokenizeDisplay(shownText(segment)));
  return Math.max(0, tokenOf.findIndex((t) => t >= shownWord));
}

/** Notes by the block they stand at, which is where their highlight ends. The rest are under ''. */
export function notesByBlock<T extends Pick<PaperNote, 'place' | 'createdAt'>>(notes: T[], blocks: ReaderBlock[]): Map<string, T[]> {
  const blockOf = new Map<number, string>();
  const keys = new Set<string>();
  for (const block of blocks) {
    keys.add(block.key);
    if (block.kind === 'paragraph') for (const s of block.segments) blockOf.set(s.index, block.key);
    else if (block.kind !== 'unread') blockOf.set(block.placed.index, block.key);
  }
  const placed = new Map<string, T[]>();
  for (const note of inPaperOrder(notes)) {
    const { place } = note;
    const key = !place ? '' : 'block' in place ? (keys.has(place.block) ? place.block : '') : (blockOf.get(place.to[0]) ?? '');
    placed.set(key, [...(placed.get(key) ?? []), note]);
  }
  return placed;
}

/**
 * Where notes go in the margin, each as close to its line as the others allow. The one at `pivot`, such as
 * the one being written, gets its own line, and the others make way above and below it.
 */
export function stackNotes(boxes: { anchor: number; height: number }[], pivot: number, gap: number): number[] {
  const tops = boxes.map((b) => b.anchor);
  const start = pivot >= 0 && pivot < boxes.length ? pivot : 0;
  for (let i = start + 1; i < boxes.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + boxes[i - 1].height + gap);
  for (let i = start - 1; i >= 0; i--) tops[i] = Math.min(tops[i], tops[i + 1] - gap - boxes[i].height);
  return tops;
}

const isBefore = (a: NoteSpot, b: NoteSpot) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

/** What the AI labs wrote about the same words as one of their notes, that note first. On the page only one of their marks shows. */
export function labNotesOn<T extends PaperNote>(notes: T[], id: string): T[] {
  const tapped = notes.find((n) => n.id === id);
  const at = tapped?.place;
  if (!tapped || !at) return [];
  const shares = ({ place }: T) => {
    if (!place) return false;
    if ('block' in place || 'block' in at) return 'block' in place && 'block' in at && place.block === at.block;
    return !isBefore(place.to, at.from) && !isBefore(at.to, place.from);
  };
  return [tapped, ...notes.filter((n) => n !== tapped && n.lab && !n.replyTo && shares(n))];
}
