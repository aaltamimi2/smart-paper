import type { PaperDocument } from '../types/paper';
import { deviceStore } from './deviceStore';
import { dropKept, readKept, writeKept } from './kept';
import type { TextOfPaper } from './pdfProcessor';

// New papers that can be read already but are not in the library yet, because their pictures are still being cut.
// They wait on this device with their PDF, so that closing the page in that time loses neither them nor the reading
// spot: the next start cuts the pictures and saves the paper under the same id.

export interface UnfinishedPaper extends TextOfPaper {
  pdf: Uint8Array<ArrayBuffer>;
  /** The project it was added to */
  projectId: string | null;
  /** The name of the file, when it was uploaded */
  uploadedAs?: string;
}

/** Questions and calls need the paper in the library */
export const STILL_ADDED = 'This paper is still being added to your library. Try again in a moment.';

const store = deviceStore('smart_paper_unfinished_papers_v1', 'papers');

/** iPhones sometimes don't answer at all when they are asked to keep something, and the paper must not wait for that */
const KEEP_WITHIN_MS = 5000;

/** Resolves to false when it could not be kept. */
export function keepUnfinished(unfinished: UnfinishedPaper): Promise<boolean> {
  const kept = store.run<unknown>('readwrite', (s) => [s.put(unfinished, unfinished.paper.id)]).then((done) => done !== null);
  return Promise.race([kept, new Promise<boolean>((resolve) => setTimeout(resolve, KEEP_WITHIN_MS, false))]);
}

export async function unfinishedPapers(ownerId: string): Promise<UnfinishedPaper[]> {
  const [found = []] = (await store.run<UnfinishedPaper[]>('readonly', (s) => [s.getAll()])) ?? [];
  return found.filter(({ paper }) => paper.ownerId === ownerId);
}

/** Without a paper, forgets all of them. */
export async function forgetUnfinished(paperId?: string): Promise<void> {
  await store.run<unknown>('readwrite', (s) => [paperId ? s.delete(paperId) : s.clear()]);
}

/** Whether this tab may finish the paper, which it then does alone for as long as it is open */
export function claimPaper(paperId: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!navigator.locks) return resolve(true);
    void navigator.locks.request(`smart-paper-unfinished-${paperId}`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise(() => {}) : undefined;
    });
  });
}

const CRASHES_KEY = 'smart_paper_unfinished_crashes_';
const MAX_CRASHES = 2;

/**
 * Cuts a paper's pictures, or answers null when the page has crashed at that before, as a phone without enough
 * memory does. Else it would crash again at every start.
 */
export async function unlessItCrashes<T>(paperId: string, cut: () => Promise<T>): Promise<T | null> {
  const key = CRASHES_KEY + paperId;
  const crashes = readKept(key, 0);
  if (crashes >= MAX_CRASHES) {
    dropKept(key);
    return null;
  }
  writeKept(key, crashes + 1);
  // A page that is left or closed has not crashed
  const onHide = () => document.hidden && writeKept(key, crashes);
  document.addEventListener('visibilitychange', onHide);
  try {
    return await cut();
  } finally {
    document.removeEventListener('visibilitychange', onHide);
    dropKept(key);
  }
}

/** The paper as it is when it has no pictures. One that names some would look incomplete for good. */
export function takeOutPictures({ segments }: PaperDocument): void {
  for (const s of segments) {
    delete s.assetKey;
    delete s.pageAssetKey;
  }
}
