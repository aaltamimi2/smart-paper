import type { NotePlace, PaperSegment } from '../../types/paper';
import { quoteBetween, shownSentenceAt, shownText } from '../reader/notes.ts';
import { tokenizeDisplay } from '../reader/wordMap.ts';

const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

/** Quotes shorter than this are found in too many places */
const FEWEST_LETTERS = 6;

/** The words of a passage that hold a quote, or null. Spaces, signs and capitals don't count, as models change them. */
function wordsOf(segment: PaperSegment, quote: string): [number, number] | null {
  const wanted = plain(quote);
  if (wanted.length < FEWEST_LETTERS) return null;
  const words = tokenizeDisplay(shownText(segment)).map((t) => plain(t.parts.map((p) => p.text).join('')));
  const at = words.join('').indexOf(wanted);
  if (at < 0) return null;
  let end = 0;
  const ends = words.map((w) => (end += w.length));
  return [ends.findIndex((e) => e > at), ends.findIndex((e) => e >= at + wanted.length)];
}

/**
 * Where a quote stands that a model took from a passage: in it, near it, or anywhere else. One that isn't in the
 * paper word for word is put at the first sentence of its passage. Null when there is no such passage either.
 */
export function placeQuote(segments: PaperSegment[], passage: number, quote: string): { quote: string; place: NotePlace } | null {
  const near = segments.map((_, i) => i).sort((a, b) => Math.abs(a - passage) - Math.abs(b - passage));
  for (const i of Number.isInteger(passage) ? near : []) {
    const segment = segments[i];
    if (segment.isBoilerplate) continue;
    const words = segment.type === 'equation' ? null : wordsOf(segment, quote);
    if (words) return placed(segments, { from: [i, words[0]], to: [i, words[1]] });
  }
  if (!segments[passage] || segments[passage].isBoilerplate) return null;
  return placed(segments, shownSentenceAt(segments, passage, 0));
}

const placed = (segments: PaperSegment[], place: Extract<NotePlace, { from: unknown }>) => ({
  quote: quoteBetween(segments, place.from, place.to),
  place,
});
