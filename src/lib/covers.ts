import { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from './firebase';
import { getActivePreviewToken, previewAssetImageUrl } from './previewClient';
import { SAMPLE_PAPER_ASSETS } from './samplePaper';
import type { PaperAssetRecord, PaperDocument } from '../types/paper';

/** The picture that stands for a paper: its first figure, or else its first page. */
export interface PaperCover {
  kind: 'figure' | 'page';
  url: string;
}

const DB_NAME = 'smart_paper_covers_v1';
const STORE = 'covers';
const loaded = new Map<string, Promise<PaperCover | null>>();

function coverKeys(paper: PaperDocument): string[] {
  const figures = paper.segments
    .filter((s) => s.type === 'figure' && s.assetKey && !s.assetKey.startsWith('page_'))
    .map((s) => s.assetKey as string);
  return [...figures.slice(0, 1), 'page_1'];
}

function toCover(asset: PaperAssetRecord): PaperCover {
  return { kind: asset.kind === 'page' ? 'page' : 'figure', url: asset.dataUrl };
}

export function pickCover(
  paper: PaperDocument,
  assets: Record<string, PaperAssetRecord>
): PaperCover | null {
  const key = coverKeys(paper).find((k) => assets[k]);
  return key ? toCover(assets[key]) : null;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const database = await openDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const request = run(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      database.close();
    }
  });
}

async function fetchCover(paper: PaperDocument): Promise<PaperCover | null> {
  const ownerId = auth.currentUser?.uid;
  if (!ownerId) {
    const token = getActivePreviewToken();
    if (!token) return null;
    for (const assetKey of coverKeys(paper)) {
      const url = previewAssetImageUrl(token, paper.id, assetKey);
      try {
        const resp = await fetch(url, { method: 'HEAD' });
        if (resp.ok) {
          return { kind: assetKey === 'page_1' ? 'page' : 'figure', url };
        }
      } catch {
        // try next fallback key
      }
    }
    return null;
  }
  const cached = await withStore<PaperCover>('readonly', (store) => store.get(paper.id));
  if (cached) return cached;
  for (const assetKey of coverKeys(paper)) {
    const found = await getDocs(
      query(
        collection(db, 'paper_assets'),
        where('ownerId', '==', ownerId),
        where('paperId', '==', paper.id),
        where('assetKey', '==', assetKey),
        limit(1)
      )
    );
    if (!found.empty) {
      const cover = toCover(found.docs[0].data() as PaperAssetRecord);
      await withStore('readwrite', (store) => store.put(cover, paper.id));
      return cover;
    }
  }
  return null;
}

/** Covers of a deleted paper must not stay on the device, nor may anyone's after signing out. */
export function forgetCover(paperId: string): void {
  loaded.delete(paperId);
  void withStore('readwrite', (store) => store.delete(paperId));
}

export function forgetAllCovers(): void {
  loaded.clear();
  void withStore('readwrite', (store) => store.clear());
}

export function useCover(paper: PaperDocument): PaperCover | null {
  const [cover, setCover] = useState<PaperCover | null>(() =>
    paper.isSample ? pickCover(paper, SAMPLE_PAPER_ASSETS) : null
  );
  useEffect(() => {
    if (paper.isSample) {
      setCover(pickCover(paper, SAMPLE_PAPER_ASSETS));
      return;
    }
    let current = true;
    let task = loaded.get(paper.id);
    if (!task) {
      task = fetchCover(paper).catch(() => null);
      loaded.set(paper.id, task);
      // An asset may still be uploading, so a miss is tried again next time.
      void task.then((found) => {
        if (!found) loaded.delete(paper.id);
      });
    }
    void task.then((found) => {
      if (current) setCover(found);
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.id]);
  return cover;
}
