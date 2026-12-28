import type { PaperSegment } from '../../types/paper';
import type { PaperLinks } from './cited.ts';

/*
 * The order in which the works that a paper cites are worth reading. An AI gives it when the reader asks. Before that,
 * and without an AI, it comes from what can be counted.
 */

/** The passages that name each entry of the list, by the place of the entry. Captions count, headings don't. */
export function placesOf(segments: PaperSegment[], { spansIn }: Pick<PaperLinks, 'spansIn'>): Map<number, number[]> {
  const places = new Map<number, number[]>();
  segments.forEach((s, i) => {
    if (s.type === 'equation' || s.type === 'heading') return;
    const named = new Set(spansIn(s.figureCaption || s.displayText, i).flatMap((span) => ('refs' in span ? span.refs : [])));
    named.forEach((ref) => places.set(ref, [...(places.get(ref) ?? []), i]));
  });
  return places;
}

/** The sentence of a text that has a character in it */
export function sentenceAt(text: string, at: number): string {
  let from = 0;
  for (const end of text.matchAll(/[.!?](?:\^[\d,–-]+)?\s+(?=[\p{Lu}[(“"])/gu)) {
    const next = end.index + end[0].length;
    if (next > at) return text.slice(from, next).trim();
    from = next;
  }
  return text.slice(from).trim();
}

/** What can be counted about an entry */
export interface Counted {
  stars?: number;
  /** Passages of the paper that name it */
  places: number;
  /** Other works of the same list that cite it */
  citedHere: number;
  citations?: number;
}

const weightOf = ({ stars = 0, places, citedHere, citations = 0 }: Counted) =>
  stars * 3 + Math.log2(1 + citedHere) * 1.5 + Math.log2(1 + places) + Math.log10(1 + citations);

/** The places of the entries, the weightiest first. Equal ones stay in the order of the list. */
export const orderByCounts = (entries: Counted[]): number[] =>
  entries
    .map((entry, at) => ({ at, weight: weightOf(entry) }))
    .sort((a, b) => b.weight - a.weight || a.at - b.at)
    .map(({ at }) => at);

const LONGEST_WHY = 160;
/** Of a longer list the AI puts only so many in order. The others follow by what can be counted. */
export const MOST_RANKED = 60;

/** The order that a model answered with. What it left out comes after the rest, in the order of `otherwise`. */
export function readOrder(answer: unknown, otherwise: number[]): { at: number; why?: string }[] {
  const listed = (answer as { order?: unknown } | null)?.order;
  const seen = new Set<number>();
  const order = (Array.isArray(listed) ? listed : []).flatMap((item) => {
    const [n, why] = Array.isArray(item) ? item : [item];
    const at = Number(n) - 1;
    if (!otherwise.includes(at) || seen.has(at)) return [];
    seen.add(at);
    const words = typeof why === 'string' ? why.replace(/\s+/g, ' ').trim().slice(0, LONGEST_WHY) : '';
    return [{ at, ...(words && { why: words }) }];
  });
  return [...order, ...otherwise.filter((at) => !seen.has(at)).map((at) => ({ at }))];
}
