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
