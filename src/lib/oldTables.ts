// Papers that were added before tables were read get the text of their tables afterwards, one paper at a
// time while nothing plays. Without it the AI can't give a value from them.
import type { PaperDocument } from '../types/paper';
import { importTools } from '../parts';
import { readKept, writeKept } from './kept';
import { saveTables } from './paperStore';
import type { PageSource } from './links';

const TRIED_KEY = 'smart_paper_tables_tried_v1';
const MOST_TRIES = 3;

export interface PaperFile {
  pdfBytes: ArrayBuffer;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
  /** The bytes are of a web page or a plain text */
  page?: PageSource;
}

/** The file isn't there to be had, so trying again is no use */
export class NoFileError extends Error {}

const tried = () => readKept<Record<string, number>>(TRIED_KEY, {});
const countTry = (paperId: string, tries: number) => writeKept(TRIED_KEY, { ...tried(), [paperId]: tries });

const lacksTables = (paper: PaperDocument): boolean =>
  !paper.isSample && paper.segments.some((s) => s.type === 'table' && s.table === undefined);

/** The next paper whose tables are still to be read, the last opened one first */
export function nextWithoutTables(papers: PaperDocument[]): PaperDocument | undefined {
  const tries = tried();
  return papers.find((p) => lacksTables(p) && (tries[p.id] ?? 0) < MOST_TRIES);
}

export async function readOldTables(
  paper: PaperDocument,
  download: (paper: PaperDocument) => Promise<PaperFile>,
  rest: () => Promise<void>
): Promise<void> {
  // Counted first, so that a paper which crashes the page isn't tried forever
  const tries = (tried()[paper.id] ?? 0) + 1;
  countTry(paper.id, tries);
  try {
    const [file, { readTablesAgain }] = await Promise.all([download(paper), importTools()]);
    await saveTables(paper, await readTablesAgain(file, paper.segments, rest));
  } catch (err) {
    if (err instanceof NoFileError) countTry(paper.id, MOST_TRIES);
    else throw err;
  }
}
