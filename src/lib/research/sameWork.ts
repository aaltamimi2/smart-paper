import type { PaperDocument } from '../../types/paper';
import { withoutVersion } from '../paperView.ts';
import { doisOf, isSameTitle } from '../published.ts';
import { titleKey } from '../recommend/rank.ts';

/*
 * Whether two records are of one paper. A preprint and its journal version count as one, since nobody wants both
 * in the library. "Part 1" and "Part 2" don't.
 */

interface Work {
  title: string;
  authors?: string;
}

/** What a literature search knows a paper by */
export interface WorkIds {
  doi?: string;
  arxiv?: string;
  pmcid?: string;
}

const FEWEST_WORDS = 5;

/** Long lists are held against a whole library at every change in it, so what was made of a text is kept */
const MOST_KEPT = 5000;
function kept<T>(make: (text: string) => T): (text?: string) => T {
  const known = new Map<string, T>();
  return (text = '') => {
    const before = known.get(text);
    if (before !== undefined) return before;
    if (known.size >= MOST_KEPT) known.clear();
    const made = make(text);
    known.set(text, made);
    return made;
  };
}
const keyOf = kept(titleKey);

/** The numbers in a title, Roman ones too, which tell the parts of a series apart */
const numbersIn = (title: string) => (title.toLowerCase().match(/\b(?:\d+|[ivx]+)\b/g) ?? []).sort().join(' ');

const namesIn = kept((authors) => new Set(authors.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/\p{L}{3,}/gu) ?? []));

function shareAnAuthor(a: Work, b: Work): boolean {
  const names = namesIn(a.authors);
  const others = [...namesIn(b.authors)];
  return !names.size || !others.length || others.some((name) => names.has(name));
}

export function isSameWork(a: Work, b: Work): boolean {
  const [one, other] = [keyOf(a.title), keyOf(b.title)];
  if (!one || !other || !shareAnAuthor(a, b)) return false;
  if (one === other) return true;
  const isLong = Math.min(one.split(' ').length, other.split(' ').length) >= FEWEST_WORDS;
  return isLong && numbersIn(a.title) === numbersIn(b.title) && isSameTitle(a.title, b.title);
}

type Owned = Pick<PaperDocument, 'title' | 'authors' | 'sourceRef'> & Partial<Pick<PaperDocument, 'segments' | 'unread'>>;

/** The paper of the library that a search found again, whether it came from an archive or as a PDF of any name */
export function findInLibrary<P extends Owned>(papers: P[], found: Work & WorkIds): P | undefined {
  const refs = [found.arxiv, found.pmcid].filter(Boolean);
  return (
    papers.find((p) => refs.includes(withoutVersion(p.sourceRef))) ??
    papers.find((p) => isSameWork(p, found)) ??
    // A title that could not be read is the name of the file. The first DOI printed in a paper is its own.
    papers.find((p) => found.doi && !/\s/.test(p.title.trim()) && p.segments?.length && doisOf({ segments: p.segments, unread: p.unread })[0] === found.doi)
  );
}
