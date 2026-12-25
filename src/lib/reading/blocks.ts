import type { HtmlTable } from './htmlTable.ts';

/** Two of the roles that text can have: it is read, or it is in a picture */
export const READ = 'read';
export const FLOATS = 'inside figures and tables';

export const countWords = (s: string) => (s.match(/\S+/g) || []).length;

/** Page position as fractions of the page: [x, y, w, h], with y measured from the top. */
export type Box = [number, number, number, number];

type BlockKind = 'heading' | 'prose' | 'equation' | 'figure' | 'table' | 'footnote';

/** The text of a table, cell by cell */
export interface TableCells {
  /** All rows from the top. Every row has the same number of cells; what spans several is in each of them. */
  rows: string[][];
  /** Which rows name the columns below them, by number. Mostly the first. */
  headers: number[];
  /** What is printed under the table */
  notes?: string;
  /** Top and bottom of each row as fractions of the page's height, measured from the top */
  pageBands?: [number, number][];
}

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
  /** The cells of a table, or null when they can't be read with certainty */
  cells?: TableCells | null;
  /** The table as arXiv's HTML gives it, until `checkTables` has compared it with the page */
  htmlTable?: HtmlTable | null;
  /** References, acknowledgements and checklists */
  isBackMatter?: boolean;
}

export interface ReadingDocument {
  title: string;
  authors: string;
  blocks: ReadingBlock[];
  /** The entries of the reference list: shown, not read */
  references: string[];
  /** Words that no rule claimed, so a loss can't go unnoticed. Should be 0. */
  audit: { unaccounted: number };
}

/** arXiv's HTML also tells how many words it has, and how many are left out on purpose, by reason. */
export interface HtmlDocument extends ReadingDocument {
  audit: { totalWords: number; leftOut: Record<string, number>; unaccounted: number };
}
