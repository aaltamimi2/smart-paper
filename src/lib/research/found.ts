import type { PaperDocument } from '../../types/paper';
import type { FoundPaper, FoundRole, Research, ResearchStage } from '../../types/research';
import { publisherOf } from '../feed/articles.ts';
import { doisOf } from '../published.ts';
import { findInLibrary, isSameWork } from './sameWork.ts';

export const STAGES: Record<ResearchStage, string> = {
  plan: 'Thinking of ways to search',
  search: 'Searching Europe PMC, arXiv and Crossref',
  follow: 'Following references and citations',
  weigh: 'Weighing the best papers',
  read: 'Reading those that are open',
  write: 'Writing it up',
};

export const ROLES: Record<FoundRole, string> = {
  foundation: 'Foundation',
  supports: 'Supports',
  against: 'Disagrees',
  method: 'Method',
  review: 'Review',
  related: 'Related',
};

/** The paper's own page, and what the link to it is called */
export function linkOf({ doi, arxiv, pmcid, epmc, venue = '' }: FoundPaper): { url: string; place: string } {
  if (doi) return { url: `https://doi.org/${encodeURI(doi)}`, place: publisherOf({ source: 'doi', ref: doi, doi, venue } as Parameters<typeof publisherOf>[0]) };
  if (arxiv) return { url: `https://arxiv.org/abs/${arxiv}`, place: 'arXiv' };
  if (pmcid) return { url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`, place: 'PubMed Central' };
  return { url: `https://europepmc.org/article/${epmc}`, place: 'Europe PMC' };
}

/** The paper of the library that a found one is, however it got there */
export function ownedAs(papers: PaperDocument[], run: Pick<Research, 'added'>, found: FoundPaper): PaperDocument | undefined {
  return papers.find((p) => p.id === run.added[found.key]) ?? findInLibrary(papers, found);
}

/** Which of the found papers a file turned out to be */
export function matchFound(paper: PaperDocument, found: FoundPaper[]): FoundPaper | undefined {
  const [doi] = doisOf(paper);
  return found.find((f) => isSameWork(f, paper)) ?? found.find((f) => f.doi && f.doi === doi);
}
