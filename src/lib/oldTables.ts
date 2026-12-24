// Papers that were added before tables were read get the text of their tables afterwards, one paper at a
// time while nothing plays. Without it the AI can't give a value from them.
import type { PaperDocument } from '../types/paper';
import { importTools } from '../parts';
import { saveTables } from './paperStore';

const TRIED_KEY = 'smart_paper_tables_tried_v1';
const MOST_TRIES = 3;

export interface OldPaperFile {
  pdfBytes: ArrayBuffer;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
}

/** The file isn't there to be had, so trying again is no use */
export class NoFileError extends Error {}

function tried(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(TRIED_KEY) || '{}');
  } catch {
    return {};
  }
}

function countTry(paperId: string, tries: number): void {
  try {
    localStorage.setItem(TRIED_KEY, JSON.stringify({ ...tried(), [paperId]: tries }));
  } catch {
    // Without storage it is tried again on the next visit
  }
}

export const lacksTables = (paper: PaperDocument): boolean =>
  !paper.isSample && paper.segments.some((s) => s.type === 'table' && s.table === undefined);

/** The next paper whose tables are still to be read, the last opened one first */
export function nextWithoutTables(papers: PaperDocument[]): PaperDocument | undefined {
  const tries = tried();
  return papers.find((p) => lacksTables(p) && (tries[p.id] ?? 0) < MOST_TRIES);
}

export async function readOldTables(
  paper: PaperDocument,
  idToken: string,
  download: (paper: PaperDocument) => Promise<OldPaperFile>,
  rest: () => Promise<void>
): Promise<void> {
  // Counted first, so that a paper which crashes the page isn't tried forever
  const tries = (tried()[paper.id] ?? 0) + 1;
  countTry(paper.id, tries);
  try {
    const [file, { readTablesAgain }] = await Promise.all([download(paper), importTools()]);
    await saveTables(paper, await readTablesAgain({ ...file, idToken }, paper.segments, rest));
  } catch (err) {
    if (err instanceof NoFileError) countTry(paper.id, MOST_TRIES);
    else throw err;
  }
}
