import type { Exchange } from './paper';

/** What a found paper is to the question */
export type FoundRole = 'foundation' | 'supports' | 'against' | 'method' | 'review' | 'related';

/** A paper that a literature search came up with */
export interface FoundPaper {
  /** How the answer names it, such as S3 */
  key: string;
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  doi?: string;
  arxiv?: string;
  pmcid?: string;
  /** Its place in Europe PMC, for papers without a DOI */
  epmc?: string;
  citations?: number;
  /** What the app can add by itself: an arXiv number or a PMC id. Missing when only the publisher has the paper. */
  open?: string;
  role: FoundRole;
  why: string;
  /** Words that stand in the paper or its abstract exactly like this */
  quote?: string;
  /** Whether the quote is from the paper's text and not only from its abstract */
  isRead?: boolean;
}

export interface ResearchResult {
  answer: string;
  papers: FoundPaper[];
  /** How many papers the archives came up with */
  looked: number;
  /** Archives that didn't answer */
  missed: string[];
}

export type ResearchStage = 'plan' | 'search' | 'follow' | 'weigh' | 'read' | 'write';

/** A question to the literature. While it is worked on, `progress` tells how far it is. */
export interface Research {
  id: string;
  question: string;
  paperId?: string;
  projectId?: string;
  createdAt: number;
  /** Null until it is finished. The list of searches has no results, only `isDone`. */
  result: ResearchResult | null;
  isDone: boolean;
  /** Papers of the library that came from a found one, by its key, such as a PDF the reader brought */
  added: Record<string, string>;
  progress?: { stage: ResearchStage; looked: number; kept: number };
  /** Where in the paper it was asked, while it is worked on. Later its `exchange` has that. */
  place?: { segmentIndex: number; label?: string; quote?: string };
  /** The question with its answer in the conversation, which has the same id. Only the last step brings it. */
  exchange?: Exchange;
}

/** Where a question to the literature comes from */
export interface ResearchOrigin {
  paperId?: string;
  projectId?: string;
  /** The passage that was open, in this edition of the paper's text, and the words that the question is about */
  segmentIndex?: number;
  edition?: number;
  quote?: string;
}
