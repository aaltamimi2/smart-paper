import { useEffect, useState } from 'react';
import { auth } from './firebase';
import { getActivePreviewToken, previewAssetImageUrl } from './previewClient';
import { SAMPLE_PAPER_ASSETS } from './samplePaper';
import type { PaperAssetRecord, PaperDocument } from '../types/paper';

/** The picture that stands for a paper: its first figure, or else its first page. */
export interface PaperCover {
  kind: 'figure' | 'page';
  url: string;
}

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

async function fetchCover(paper: PaperDocument): Promise<PaperCover | null> {
  const ownerId = auth.currentUser?.uid;
  if (ownerId) {
    for (const assetKey of coverKeys(paper)) {
      const url = `/api/papers/${encodeURIComponent(paper.id)}/assets/${encodeURIComponent(assetKey)}`;
      try {
        const resp = await fetch(url, { method: 'HEAD', credentials: 'same-origin' });
        if (resp.ok) {
          return { kind: assetKey === 'page_1' ? 'page' : 'figure', url };
        }
      } catch {
        // try next fallback key
      }
    }
    return null;
  }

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

/** Covers of a deleted paper must not stay cached in memory after deletion or sign-out. */
export function forgetCover(paperId: string): void {
  loaded.delete(paperId);
}

export function forgetAllCovers(): void {
  loaded.clear();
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
