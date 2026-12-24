import type { PaperDocument } from '../types/paper';
import { deviceStore } from './deviceStore';

// The texts of the library's papers, kept on this device. They are most of a paper's size and never
// change by reading, so they are not downloaded again on every visit.

const TEXT_FIELDS = ['chapters', 'symbolRegistry', 'pronunciationGlossary', 'segments', 'unread', 'textRev'] as const;

export type PaperText = Pick<PaperDocument, (typeof TEXT_FIELDS)[number]>;
/** What is always read from the library: reading position, shelf, rating, dates and so on */
export type PaperSummary = Omit<PaperDocument, Exclude<keyof PaperText, 'textRev'>>;

const store = deviceStore('smart_paper_texts_v1', 'texts');

export function textOf({ chapters, symbolRegistry, pronunciationGlossary, segments, unread, textRev }: PaperDocument): PaperText {
  return { chapters, symbolRegistry, pronunciationGlossary, segments, ...(unread ? { unread } : {}), textRev };
}

export async function keptPaperTexts(paperIds: string[]): Promise<Map<string, PaperText>> {
  if (paperIds.length === 0) return new Map();
  const found = await store.run<PaperText | undefined>('readonly', (s) => paperIds.map((id) => s.get(id)));
  return new Map(paperIds.flatMap((id, i) => (found?.[i] ? [[id, found[i]]] : [])));
}

/** With `library`, the ids of all its papers, texts of papers that are gone are dropped. */
export async function keepPaperTexts(papers: PaperDocument[], library?: string[]): Promise<void> {
  // A text that came back empty was not ready yet
  const ready = papers.filter((p) => p.segments.length > 0);
  await store.run<unknown>('readwrite', (s) => ready.map((p) => s.put(textOf(p), p.id)));
  if (!library) return;
  const [kept = []] = (await store.run<IDBValidKey[]>('readonly', (s) => [s.getAllKeys()])) ?? [];
  const gone = kept.filter((id) => !library.includes(id as string));
  if (gone.length > 0) await store.run<unknown>('readwrite', (s) => gone.map((id) => s.delete(id)));
}

/** Without a paper, forgets the texts of all papers. */
export async function forgetPaperTexts(paperId?: string): Promise<void> {
  await store.run<unknown>('readwrite', (s) => [paperId ? s.delete(paperId) : s.clear()]);
}
