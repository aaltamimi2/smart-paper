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

/** Characters of a paper in which its title and authors stand */
const OPENING = 700;
/** Words before a title that say the paper is about that one, and not it */
const ABOUT = /\b(?:comments?|reply|response|erratum|corrigendum|correction|addendum)\b/;
const openings = new WeakMap<object, string>();

function openingOf({ authors = '', segments, unread = [] }: Partial<Pick<PaperDocument, 'authors' | 'segments' | 'unread'>>): string {
  if (!segments) return '';
  let opening = openings.get(segments);
  if (opening === undefined) {
    // With the line of the journal for a title, the title itself can be taken for the authors, or for a line to skip
    const skipped = unread.filter((u) => u.kind !== 'reference' && u.afterSegmentIndex < 1).map((u) => u.text);
    opening = [authors, ...skipped, ...segments.slice(0, 12).map((s) => s.displayText)].join(' ');
    openings.set(segments, (opening = ` ${titleKey(opening.slice(0, OPENING))} `));
  }
  return opening;
}

/**
 * Whether a paper begins with the title and an author of a work. That tells a scan whose title was read wrong, as
 * when the line of the journal above it was taken for it. A title that does stand there was read right, and counts.
 */
export function beginsAs(paper: Work & Partial<Pick<PaperDocument, 'segments' | 'unread'>>, work: Work): boolean {
  const opening = openingOf(paper);
  const isLong = (key: string) => key.split(' ').length >= FEWEST_WORDS;
  const [own, title] = [keyOf(paper.title), keyOf(work.title)];
  if (!isLong(title) || (isLong(own) && opening.includes(` ${own} `))) return false;
  const at = opening.indexOf(` ${title} `);
  if (at < 0 || ABOUT.test(opening.slice(0, at))) return false;
  return [...namesIn(work.authors)].some((name) => namesIn(paper.authors).has(name) || opening.includes(` ${name} `));
}

type Owned = Pick<PaperDocument, 'title' | 'authors' | 'sourceRef'> & Partial<Pick<PaperDocument, 'segments' | 'unread'>>;

/** The paper of the library that a search found again, whether it came from an archive or as a PDF of any name */
export function findInLibrary<P extends Owned>(papers: P[], found: Work & WorkIds): P | undefined {
  const refs = [found.arxiv, found.pmcid].filter(Boolean);
  return (
    papers.find((p) => refs.includes(withoutVersion(p.sourceRef))) ??
    papers.find((p) => isSameWork(p, found)) ??
    // A title that could not be read is the name of the file. The first DOI printed in a paper is its own.
    papers.find((p) => found.doi && !/\s/.test(p.title.trim()) && p.segments?.length && doisOf({ segments: p.segments, unread: p.unread })[0] === found.doi) ??
    papers.find((p) => beginsAs(p, found))
  );
}
