import { createContext, useContext } from 'react';
import type { PaperDocument, Project } from '../../types/paper';
import type { FoundPaper, Research } from '../../types/research';
import { withoutVersion } from '../paperView';
import { titleKey } from '../recommend/rank';
import type { FoundPapers } from '../research/useFoundPapers';
import type { Article } from './articles';

/** The new articles stand in for a search of the literature, so that a PDF for one is added like that of a found paper */
export const FEED: Research = { id: 'feed', question: 'New articles', createdAt: 0, result: null, isDone: true, added: {} };

export const asFound = ({ ref, title, authors, venue, publishedOn, doi }: Article): FoundPaper => ({
  key: ref,
  title,
  authors,
  venue,
  year: Number(/^\d{4}/.exec(publishedOn)?.[0]) || undefined,
  doi: doi ?? ref,
  role: 'related',
  why: '',
});

/** What an article that only its publisher has needs, to be added with a PDF that the reader brings */
export interface ArticleAdding {
  found: FoundPapers;
  /** Where the PDFs go, null for the library alone */
  project: Project | null;
  onChangeInto: (projectId: string | null) => void;
  /** Papers that came from an article, by its reference */
  added: Record<string, string>;
}

const nothing = () => {};
export const ArticleAddingContext = createContext<ArticleAdding>({
  found: { arrivals: [], addOpen: nothing, addFiles: nothing, dismiss: nothing },
  project: null,
  onChangeInto: nothing,
  added: {},
});
export const useArticleAdding = () => useContext(ArticleAddingContext);

let last: { papers: PaperDocument[]; byRef: Map<string, PaperDocument>; byTitle: Map<string, PaperDocument> } | undefined;

/** The paper of the library that an article is. Every card asks, so the library is gone through once for all. */
export function ownedAs(article: Article, papers: PaperDocument[], added: Record<string, string>): PaperDocument | undefined {
  if (last?.papers !== papers) {
    last = {
      papers,
      byRef: new Map(papers.map((p) => [withoutVersion(p.sourceRef), p])),
      byTitle: new Map(papers.map((p) => [titleKey(p.title), p])),
    };
  }
  const addedId = added[article.ref];
  return last.byRef.get(article.ref) ?? last.byTitle.get(titleKey(article.title)) ?? (addedId ? papers.find((p) => p.id === addedId) : undefined);
}
