import type { NotePlace, NoteSpot, PaperNote, PaperSegment } from '../../types/paper';
import { captionText } from './document.ts';
import { mapSpokenToDisplay, spokenWords, tokenizeDisplay, type DisplayToken } from './wordMap.ts';

/** Words `from` up to and including `to` of one passage, in the colour of a highlight. */
export interface Mark {
  id: string;
  from: number;
  to: number;
}

/** The marks of every passage, by its number, and of the blocks that aren't read aloud, by their key. */
export type Marks = Map<number | string, Mark[]>;

export function marksOf(notes: PaperNote[]): Marks {
  const marks: Marks = new Map();
  const add = (key: number | string, mark: Mark) => marks.set(key, [...(marks.get(key) ?? []), mark]);
  for (const { id, place } of notes) {
    if (!place) continue;
    if ('block' in place) {
      add(place.block, { id, from: 0, to: Infinity });
      continue;
    }
    const [first, last] = [place.from[0], place.to[0]];
    for (let i = first; i <= last; i++) {
      add(i, { id, from: i === first ? place.from[1] : 0, to: i === last ? place.to[1] : Infinity });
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

const tokenText = (token: DisplayToken) => token.parts.map((p) => (p.math ? `$${p.text}$` : p.text)).join('');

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
  const at = tokenOf[Math.max(0, spokenWord)] ?? 0;
  let from = at;
  while (from > 0 && !tokens[from].startsSentence) from -= 1;
  let to = at;
  while (to + 1 < tokens.length && !tokens[to + 1].startsSentence) to += 1;
  return { from: [index, from], to: [index, to] };
}

/** Which passage or block a note is at, as addresses and sources name it */
export const placeKey = (place?: NotePlace): string | undefined =>
  place && ('block' in place ? place.block : String(place.from[0]));

/** Notes in the order of the paper. Those with no place come last, as do those on parts that aren't read. */
export function inPaperOrder(notes: PaperNote[]): PaperNote[] {
  const at = ({ place }: PaperNote): NoteSpot => (place && 'from' in place ? place.from : [Infinity, 0]);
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
