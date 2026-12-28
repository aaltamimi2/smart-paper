import type { PaperDocument } from '../../types/paper';
import type { CitedWork, KnownReference } from '../../types/references';
import type { FoundPaper, Research } from '../../types/research';
import { withoutVersion } from '../paperView.ts';
import { doisIn } from '../published.ts';
import { titleKey } from '../recommend/rank.ts';
import { findInLibrary } from '../research/sameWork.ts';
import { nameAndYear } from '../roadmap/steps.ts';
import type { Reference } from './cited.ts';

/*
 * A paper's references beside the reader's library: which of them it has, and how one gets there. The list of a paper
 * stands in for a search of the literature, so that its works are added in the same way as found papers.
 */

const LIST = 'references ';

/** The reference list of a paper as a search whose results are its entries */
export const asSearch = (paper: Pick<PaperDocument, 'id' | 'title'>): Research => ({
  id: LIST + paper.id,
  question: paper.title,
  paperId: paper.id,
  createdAt: 0,
  result: null,
  isDone: true,
  added: {},
});

/** Whether an id is one of these, of which the server knows nothing */
export const isReferenceList = (id: string): boolean => id.startsWith(LIST);

export const asFound = (work: CitedWork, key: string): FoundPaper => ({ ...work, key, role: 'related', why: '' });

/** Titles that are shorter also stand in entries of other works */
const FEWEST_LETTERS = 24;
const FEWEST_WORDS = 4;

/** Papers are printed with and without hyphens, as in "coarse-grained" and "coarse grained" */
const bareText = (text: string) => titleKey(text.replace(/[-\u2010-\u2015]\s*/g, ' '));

/** Finds the paper of the library that an entry names, by its record or, before there is one, by the printed words */
export function libraryFinder(papers: PaperDocument[]): (entry: Reference, known?: Pick<KnownReference, 'work'>) => PaperDocument | undefined {
  const titled = papers.flatMap((paper) => {
    const title = bareText(paper.title);
    return title.length >= FEWEST_LETTERS && title.split(' ').length >= FEWEST_WORDS ? [{ paper, title: ` ${title} ` }] : [];
  });
  const byRef = new Map(papers.map((p) => [withoutVersion(p.sourceRef), p]));
  return ({ text }, known) => {
    if (known?.work) {
      const owned = findInLibrary(papers, known.work);
      if (owned) return owned;
    }
    const arxiv = text.match(/(?<!\d)\d{4}\.\d{4,5}(?!\d)/)?.[0];
    if (arxiv && byRef.has(arxiv)) return byRef.get(arxiv);
    const words = ` ${bareText(text)} `;
    return titled.find(({ title }) => words.includes(title))?.paper;
  };
}

/** Where to look for an entry that the archives don't have */
export function linkOfEntry({ text }: Reference): { url: string; label: string } {
  const [doi] = doisIn(text);
  if (doi) return { url: `https://doi.org/${encodeURI(doi)}`, label: 'Open at its publisher' };
  return { url: `https://scholar.google.com/scholar?q=${encodeURIComponent(text.slice(0, 300))}`, label: 'Search in Google Scholar' };
}

/** "Marrink 2007", or the number that the paper gives it */
export const nameOf = (entry: Reference): string => entry.label || authorAndYear(entry);

/** "Marrink 2007", from the archives' record or the printed words */
export function authorAndYear({ text, index }: Reference, work?: CitedWork | null): string {
  if (work?.authors) return nameAndYear(work.authors, work.year);
  const year = text.match(/(?<!\d)(?:1[89]|20)\d\d(?!\d)/)?.[0];
  const surname = text.match(/\p{Lu}[\p{L}'’-]*\p{Ll}[\p{L}'’-]*/u)?.[0];
  return [surname, year].filter(Boolean).join(' ') || String(index + 1);
}
