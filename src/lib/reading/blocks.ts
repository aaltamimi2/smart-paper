/** Page position as fractions of the page: [x, y, w, h], with y measured from the top. */
export type Box = [number, number, number, number];

export type BlockKind = 'heading' | 'prose' | 'equation' | 'figure' | 'table' | 'footnote';

/**
 * One piece of a paper in reading order. Both sources, the PDF itself and arXiv's HTML,
 * produce these, so everything after them is shared.
 *
 * `text` holds the authors' words. Inline mathematics is written as `$TeX$`.
 */
export interface ReadingBlock {
  kind: BlockKind;
  page: number;
  text: string;
  /** Heading depth, 1 for a top-level section */
  level?: number;
  /** "Equation (3)", "Figure 2", "Table 1", or a footnote's number */
  label?: string;
  /** Set on equations when their exact TeX is known */
  tex?: string;
  /** Where to crop the picture of an equation, figure or table */
  box?: Box;
  /** References, acknowledgements and checklists */
  isBackMatter?: boolean;
}

/** What happened to every word on the pages, so a loss can't go unnoticed. */
export interface ReadingAudit {
  source: 'pdf' | 'arxiv-html' | 'word';
  totalWords: number;
  /** Words that are read aloud or shown as text */
  readWords: number;
  /** Words left out on purpose, by reason */
  leftOut: Record<string, number>;
  /** Words that are in none of the groups above. Should be 0. */
  unaccounted: number;
}

export interface ReadingDocument {
  title: string;
  authors: string;
  blocks: ReadingBlock[];
  /** The entries of the reference list: shown, not read */
  references: string[];
  audit: ReadingAudit;
}
