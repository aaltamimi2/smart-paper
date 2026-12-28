import type { FoundPaper } from './research';

/** What the archives have on a work that a paper cites. `open` is a copy that the app can add by itself. */
export type CitedWork = Omit<FoundPaper, 'key' | 'role' | 'why' | 'quote' | 'isRead'> & { abstract?: string };

/** 2 is a landmark that everyone in the field knows, 1 is important, 0 is neither */
export type Stars = 0 | 1 | 2;

/** What is known of one entry of a reference list */
export interface KnownReference {
  /** Null when the archives don't have it, and before they were asked */
  work: CitedWork | null;
  isLookedUp: boolean;
  /** The archives were also asked for its abstract and an open copy */
  isDetailed: boolean;
  /** Missing before the paper's references were rated */
  stars?: Stars;
  /** What the stars are for */
  why?: string;
  /** The model that gave the stars, or "counts" when they go by citations alone */
  ratedBy?: string;
  /** Other papers of the library that cite it too, as far as that is known */
  alsoIn: string[];
}

/** By the key of the entry, as `keyOf` makes it */
export type KnownReferences = Record<string, KnownReference>;

/** How the references of a paper hang together, and the order in which they are worth reading */
export interface ReferenceMap {
  /** Which cites which, by their keys. Null before the archives were asked. */
  links: [citing: string, cited: string][] | null;
  /** The most important first. Null before the reader asked for it. */
  order: { key: string; why?: string }[] | null;
  /** The model that gave the order, or "counts" when it goes by what can be counted */
  rankedBy?: string;
}

/** A reference that the reader picked to read */
export interface ReferencePick {
  /** The paper that cites it */
  paperId: string;
  key: string;
  /** Its place in the list, from 0 */
  place: number;
  /** The entry as it is printed */
  entry: string;
  work: CitedWork | null;
  stars?: Stars;
  /** Its place by importance, from 0, once the list was put in order */
  rank?: number;
  /** What the reader said. Without it the paper's shelf tells whether it was read. */
  done?: boolean;
  pickedAt: number;
}
