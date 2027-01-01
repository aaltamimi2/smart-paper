import { deviceStore } from '../deviceStore';

// The PDFs of the papers that were last read on their own pages, kept on this device. They open at once then, also
// without a signal.

interface KeptPdf {
  /** Where the paper came from, as another file can take its place */
  ref: string;
  bytes: ArrayBuffer;
  openedAt: number;
}

const MOST = 12;
const store = deviceStore('smart_paper_pdfs_v1', 'pdfs');

export async function keptPdf(paperId: string, ref: string): Promise<ArrayBuffer | null> {
  const [found] = (await store.run<KeptPdf | undefined>('readonly', (s) => [s.get(paperId)])) ?? [];
  return found?.ref === ref ? found.bytes : null;
}

export async function keepPdf(paperId: string, ref: string, bytes: ArrayBuffer): Promise<void> {
  const times = (await store.run<unknown>('readonly', (s) => [s.getAllKeys()])) ?? [];
  const ids = (times[0] as string[] | undefined) ?? [];
  if (ids.length >= MOST && !ids.includes(paperId)) {
    const all = (await store.run<KeptPdf>('readonly', (s) => ids.map((id) => s.get(id)))) ?? [];
    const oldest = ids.map((id, i) => ({ id, at: all[i]?.openedAt ?? 0 })).sort((a, b) => a.at - b.at);
    await store.run<unknown>('readwrite', (s) => oldest.slice(0, ids.length - MOST + 1).map(({ id }) => s.delete(id)));
  }
  await store.run<unknown>('readwrite', (s) => [s.put({ ref, bytes, openedAt: Date.now() } satisfies KeptPdf, paperId)]);
}

/** Without a paper, forgets all of them. */
export async function forgetPdfs(paperId?: string): Promise<void> {
  await store.run<unknown>('readwrite', (s) => [paperId ? s.delete(paperId) : s.clear()]);
}
