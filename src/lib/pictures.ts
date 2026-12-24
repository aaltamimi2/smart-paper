import { getIdToken } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { auth, plainDb } from './firebase';
import { isPage, pictureId } from './pictureKeys';
import { previewAssetImageUrl } from './previewClient';
import type { PaperAssetRecord } from '../types/paper';

// A paper's figures, tables and page pictures. They never change once made, so each device keeps
// the ones it has seen, and the database is asked for a picture by its name and only once. That
// matters because the free database allowance counts every 4 KB read, and the pictures of one long
// paper come to 20 MB.

export type PictureMap = Record<string, PaperAssetRecord>;
/** Why the database did not answer. A picture it does not have is not a problem but `missing`. */
export type PictureProblem = 'allowance' | 'connection';

export const ALLOWANCE_MESSAGE =
  'Today’s free database allowance is used up. It resets at midnight Pacific time.';

const ASSETS_COL = 'paper_assets';
const AT_ONCE = 6;

export function problemOf(err: unknown): PictureProblem {
  return (err as { code?: string })?.code === 'resource-exhausted' ? 'allowance' : 'connection';
}

/* ------------------------------------------------------------- on this device */

const PICTURES = 'pictures';
/** Names of pictures that are on this device but not in the database yet */
const UNSAVED = 'unsaved';
let opening: Promise<IDBDatabase | null> | null = null;

function openStore(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open('smart_paper_pictures_v1', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(PICTURES);
        request.result.createObjectStore(UNSAVED);
      };
      request.onsuccess = () => {
        const store = request.result;
        // Phones close it behind a page in the background
        store.onclose = () => (opening = null);
        resolve(store);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** Resolves to undefined when the device keeps nothing, as in some private windows. */
async function onDevice<T>(
  mode: IDBTransactionMode,
  run: (pictures: IDBObjectStore, unsaved: IDBObjectStore) => { readonly result: T }[]
): Promise<T[] | undefined> {
  const store = await openStore();
  if (!store) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = store.transaction([PICTURES, UNSAVED], mode);
      const requests = run(tx.objectStore(PICTURES), tx.objectStore(UNSAVED));
      tx.oncomplete = () => resolve(requests.map((r) => r.result));
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      opening = null;
      resolve(undefined);
    }
  });
}

const ofPaper = (paperId: string) => IDBKeyRange.bound(`${paperId}__`, `${paperId}__\uffff`);

export function forgetPictures(paperId: string): void {
  void onDevice<unknown>('readwrite', (pictures, unsaved) => [
    pictures.delete(ofPaper(paperId)),
    unsaved.delete(ofPaper(paperId)),
  ]);
}

/** Nobody's pictures may stay on the device after signing out. */
export async function forgetAllPictures(): Promise<void> {
  await onDevice<unknown>('readwrite', (pictures, unsaved) => [pictures.clear(), unsaved.clear()]);
}

/* -------------------------------------------------------------------- loading */

async function fromPreview(token: string, paperId: string, assetKey: string): Promise<PaperAssetRecord | null> {
  const resp = await fetch(previewAssetImageUrl(token, paperId, assetKey));
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw Object.assign(new Error(`Picture ${assetKey}: ${resp.status}`), {
      code: resp.status === 503 ? 'resource-exhausted' : 'unavailable',
    });
  }
  const blob = await resp.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const { width, height } = await createImageBitmap(blob).catch(() => ({ width: 0, height: 0 }));
  const kind = isPage(assetKey) ? 'page' : assetKey.startsWith('table') ? 'table' : 'figure';
  return { ownerId: 'preview', paperId, assetKey, kind, pageNumber: 1, dataUrl, width, height, createdAt: 0 };
}

async function fromDatabase(paperId: string, assetKey: string): Promise<PaperAssetRecord | null> {
  try {
    const found = await getDoc(doc(plainDb, ASSETS_COL, pictureId(paperId, assetKey)));
    return found.exists() ? (found.data() as PaperAssetRecord) : null;
  } catch (err) {
    // The rules look at a picture's owner, so they refuse one that does not exist
    if ((err as { code?: string }).code === 'permission-denied') return null;
    throw err;
  }
}

/**
 * Finds pictures on this device or else in the database, and hands them over in groups as they
 * arrive. Without an account, `previewToken` opens a shared library.
 */
export async function loadPictures(
  paperId: string,
  keys: string[],
  previewToken: string | null,
  onFound: (found: PictureMap) => void
): Promise<{ missing: string[]; problem: PictureProblem | null }> {
  const signedIn = Boolean(auth.currentUser);
  if (!keys.length || (!signedIn && !previewToken)) return { missing: keys, problem: null };

  const kept = signedIn
    ? await onDevice<PaperAssetRecord | undefined>('readonly', (pictures) =>
        keys.map((k) => pictures.get(pictureId(paperId, k)))
      )
    : undefined;
  const local = (kept ?? []).filter((p) => p !== undefined);
  if (local.length) onFound(Object.fromEntries(local.map((p) => [p.assetKey, p])));

  const have = new Set(local.map((p) => p.assetKey));
  const waiting = keys.filter((k) => !have.has(k));
  const missing: string[] = [];
  let problem: PictureProblem | null = null;
  let group: PictureMap = {};
  const handOver = () => {
    if (Object.keys(group).length) onFound(group);
    group = {};
  };
  const timer = setInterval(handOver, 300);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let key = waiting.shift(); key; key = waiting.shift()) {
        if (problem) {
          missing.push(key);
          continue;
        }
        try {
          const picture = signedIn
            ? await fromDatabase(paperId, key)
            : await fromPreview(previewToken as string, paperId, key);
          if (!picture) {
            missing.push(key);
            continue;
          }
          group[key] = picture;
          if (signedIn) {
            void onDevice('readwrite', (pictures) => [pictures.put(picture, pictureId(paperId, key as string))]);
          }
        } catch (err) {
          missing.push(key);
          problem = problemOf(err);
        }
      }
    })
  );
  clearInterval(timer);
  handOver();
  return { missing, problem };
}

/* --------------------------------------------------------------------- saving */

async function upload(picture: PaperAssetRecord): Promise<void> {
  const { ownerId, paperId, assetKey, kind, pageNumber, dataUrl, createdAt } = picture;
  const side = (n: number) => Math.min(4096, Math.max(1, Math.round(n || 1)));
  try {
    await setDoc(doc(plainDb, ASSETS_COL, pictureId(paperId, assetKey)), {
      ownerId,
      paperId,
      assetKey,
      kind,
      pageNumber,
      dataUrl,
      width: side(picture.width),
      height: side(picture.height),
      createdAt: createdAt || Date.now(),
    });
  } catch (err) {
    // Pictures can't be replaced, so this one is there already, or its account or paper is gone
    if ((err as { code?: string }).code !== 'permission-denied') throw err;
  }
}

/** The pictures are on this device, but not all of them are saved for the others yet. */
export class PicturesUnsavedError extends Error {}

/** Keeps new pictures on this device and saves them for the reader's other devices. */
export async function savePictures(pictures: PaperAssetRecord[]): Promise<void> {
  for (const p of pictures) inLibrary.add(p.paperId);
  const usable = pictures.filter((p) => p.dataUrl && p.dataUrl.length <= 740_000);
  const kept = await onDevice<unknown>('readwrite', (store, unsaved) =>
    usable.flatMap((p) => {
      const id = pictureId(p.paperId, p.assetKey);
      return [store.put(p, id), unsaved.put(true, id)];
    })
  );
  if (kept) {
    return savePending().catch((err) => {
      throw new PicturesUnsavedError('Some pictures are not saved yet', { cause: err });
    });
  }
  const queue = [...usable];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await upload(next);
    })
  );
}

let saving: Promise<void> | null = null;
let savingAgain = false;

/**
 * Saves the pictures that are only on this device, for example because the page was closed or the
 * allowance ran out halfway. Rejects at the first one that can't be saved; the rest wait.
 */
export function savePending(): Promise<void> {
  if (saving) {
    savingAgain = true;
    return saving;
  }
  saving = (async () => {
    do {
      savingAgain = false;
      await saveUnsaved();
    } while (savingAgain);
  })().finally(() => (saving = null));
  return saving;
}

/** Papers known to be in the library, so that they are not looked up again */
const inLibrary = new Set<string>();

/** A paper may have been deleted on another device while its pictures waited here. */
async function forgetIfDeleted(paperId: string): Promise<void> {
  if (inLibrary.has(paperId)) return;
  const exists = await getDoc(doc(plainDb, 'papers', paperId)).then(
    (found) => found.exists(),
    (err) => {
      if ((err as { code?: string }).code === 'permission-denied') return false;
      throw err;
    }
  );
  if (exists) inLibrary.add(paperId);
  else forgetPictures(paperId);
}

async function saveUnsaved(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const [ids = []] = (await onDevice('readonly', (_, unsaved) => [unsaved.getAllKeys()])) ?? [];
  // Figures before pages, which only the video needs
  const queue = (ids as string[]).sort((a, b) => Number(a.includes('__page_')) - Number(b.includes('__page_')));
  if (!queue.length) return;
  await getIdToken(user);
  const papers = new Set(queue.map((id) => id.slice(0, id.indexOf('__'))));
  for (const paperId of papers) await forgetIfDeleted(paperId);
  let failure: unknown = null;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let id = queue.shift(); id && !failure; id = queue.shift()) {
        const name = id;
        const [picture] = (await onDevice<PaperAssetRecord | undefined>('readonly', (p) => [p.get(name)])) ?? [];
        // Another account's pictures wait until it signs in again
        if (picture && picture.ownerId !== user.uid) continue;
        try {
          if (picture) await upload(picture);
          await onDevice('readwrite', (_, unsaved) => [unsaved.delete(name)]);
        } catch (err) {
          failure ??= err;
        }
      }
    })
  );
  if (failure) throw failure;
}
