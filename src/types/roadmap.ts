import type { FoundPaper } from './research';

/** What a list says about one of its papers, as read by `readList` */
export interface ListedPaper {
  /** Its place in the list, from 1 */
  number: number;
  title: string;
  /** The title could not be told from the words around it, so the archives' own is better */
  isGuess?: boolean;
  /** What the list calls it, such as "The Curvature Elasticity Functional" */
  headline?: string;
  authors?: string;
  year?: number;
  venue?: string;
  doi?: string;
  arxiv?: string;
  pmcid?: string;
  /** The words that name it, to look for it in the archives */
  entry: string;
  /** Why the list has it, with bold words and formulas */
  why?: string;
  /** The list has a tick on it */
  isDone?: boolean;
  /** Which of the parts it is in, from 0 */
  part?: number;
}

export interface RoadmapPart {
  name: string;
  note?: string;
  /** What the reader can do after it */
  goal?: string;
  /** When to read it, such as "Weeks 1–3" */
  pace?: string;
}

/** A shorter way through the list, by the numbers of its papers in the order to read them */
export interface RoadmapPath {
  name: string;
  numbers: number[];
}

export interface ReadingList {
  name: string;
  about?: string;
  parts: RoadmapPart[];
  paths: RoadmapPath[];
  papers: ListedPaper[];
}

/** What the archives have on a paper. `open` is a copy that the app can add by itself. */
export type RoadmapWork = Omit<FoundPaper, 'key' | 'role' | 'why' | 'quote' | 'isRead'>;

export interface RoadmapStep extends ListedPaper {
  /** Null when the archives don't have it, and before they were asked */
  work: RoadmapWork | null;
  isLookedUp: boolean;
  /** The paper of the library that it became, when the reader added it here */
  paperId?: string;
  /** What the reader said. Without it the paper's shelf tells whether it was read. */
  done?: boolean;
  isSkipped?: boolean;
}

/** Papers to read one after the other */
export interface Roadmap extends Omit<ReadingList, 'papers'> {
  id: string;
  /** The project that its papers go into */
  projectId?: string;
  steps: RoadmapStep[];
  createdAt: number;
}

/** What the reader can change about a step. Null forgets what they said. */
export interface StepPatch {
  done?: boolean | null;
  isSkipped?: boolean;
  paperId?: string;
}
