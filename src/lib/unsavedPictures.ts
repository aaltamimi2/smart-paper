import type { PaperAssetRecord } from '../types/paper';

// Pictures that are not in the library yet. They wait on this device, so that closing the page or a
// used-up storage allowance halfway through an import doesn't lose them.

const STORE = 'pictures';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open('smart_paper_unsaved_pictures_v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Resolves to null when the device keeps nothing, as in some private windows. */
async function onDevice<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => { readonly result: T }[]): Promise<T[] | null> {
  const database = await open();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(STORE, mode);
      const requests = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(requests.map((r) => r.result));
      tx.onerror = tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      database.close();
    }
  });
}

const nameOf = (p: Pick<PaperAssetRecord, 'paperId' | 'assetKey'>) => [p.paperId, p.assetKey];
const ofPaper = (paperId: string) => IDBKeyRange.bound([paperId], [paperId, []]);

/** Resolves to false when they could not be kept. */
export async function holdPictures(pictures: PaperAssetRecord[]): Promise<boolean> {
  return (await onDevice<unknown>('readwrite', (store) => pictures.map((p) => store.put(p, nameOf(p))))) !== null;
}

export async function heldPictures(paperId?: string): Promise<PaperAssetRecord[]> {
  const found = await onDevice<PaperAssetRecord[]>('readonly', (store) => [store.getAll(paperId ? ofPaper(paperId) : undefined)]);
  return found?.[0] ?? [];
}

export async function releasePicture(picture: PaperAssetRecord): Promise<void> {
  await onDevice<unknown>('readwrite', (store) => [store.delete(nameOf(picture))]);
}

/** Without a paper, forgets those of all papers. */
export async function forgetHeldPictures(paperId?: string): Promise<void> {
  await onDevice<unknown>('readwrite', (store) => [paperId ? store.delete(ofPaper(paperId)) : store.clear()]);
}
