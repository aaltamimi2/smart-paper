import { useEffect, useState } from 'react';
import { auth } from './firebase';
import { loadPictures } from './pictures';
import { getActivePreviewToken } from './previewClient';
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
  const signedIn = Boolean(auth.currentUser);
  if (signedIn) {
    const cached = await withStore<PaperCover>('readonly', (store) => store.get(paper.id));
    if (cached) return cached;
  }
  for (const assetKey of coverKeys(paper)) {
    let cover: PaperCover | null = null;
    const { problem } = await loadPictures(paper.id, [assetKey], getActivePreviewToken(), (found) => {
      cover = toCover(found[assetKey]);
    });
    if (cover && signedIn) await withStore('readwrite', (store) => store.put(cover, paper.id));
    if (cover) return cover;
    // The next picture would not load either, and a page must not stand in for the figure for good
    if (problem) return null;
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
