import type { PaperAssetRecord } from '../types/paper';
import { deviceStore } from './deviceStore';

// Pictures that are not in the library yet. They wait on this device, so that closing the page or a
// used-up storage allowance halfway through an import doesn't lose them.

const store = deviceStore('smart_paper_unsaved_pictures_v1', 'pictures');

const nameOf = (p: Pick<PaperAssetRecord, 'paperId' | 'assetKey'>) => [p.paperId, p.assetKey];
const ofPaper = (paperId: string) => IDBKeyRange.bound([paperId], [paperId, []]);

/** Resolves to false when they could not be kept. */
export async function holdPictures(pictures: PaperAssetRecord[]): Promise<boolean> {
  return (await store.run<unknown>('readwrite', (s) => pictures.map((p) => s.put(p, nameOf(p))))) !== null;
}

export async function heldPictures(paperId?: string): Promise<PaperAssetRecord[]> {
  const found = await store.run<PaperAssetRecord[]>('readonly', (s) => [s.getAll(paperId ? ofPaper(paperId) : undefined)]);
  return found?.[0] ?? [];
}

export async function releasePicture(picture: PaperAssetRecord): Promise<void> {
  await store.run<unknown>('readwrite', (s) => [s.delete(nameOf(picture))]);
}

/** Without a paper, forgets those of all papers. */
export async function forgetHeldPictures(paperId?: string): Promise<void> {
  await store.run<unknown>('readwrite', (s) => [paperId ? s.delete(ofPaper(paperId)) : s.clear()]);
}
