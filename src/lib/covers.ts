import { useCallback, useState } from 'react';
import { auth } from './firebase';
import { keyInEdition } from './pictureKeys';
import { getActivePreviewToken, previewAssetImageUrl } from './previewClient';
import { SAMPLE_PAPER_ASSETS } from './samplePaper';
import { freshPictures } from './usePaperPictures';
import type { PaperAssetRecord, PaperDocument } from '../types/paper';

/** The picture that stands for a paper: its first figure, or else its first page. */
export interface PaperCover {
  kind: 'figure' | 'page';
  url: string;
}

const firstPage = ({ edition }: PaperDocument) => keyInEdition('page_1', edition);

function coverKeys(paper: PaperDocument): string[] {
  const figure = paper.segments.find((s) => s.type === 'figure' && s.assetKey && !s.assetKey.startsWith('page_'));
  return figure?.assetKey ? [figure.assetKey, firstPage(paper)] : [firstPage(paper)];
}

export function pickCover(
  paper: PaperDocument,
  assets: Record<string, PaperAssetRecord>
): PaperCover | null {
  const asset = assets[coverKeys(paper).find((k) => assets[k]) ?? ''];
  return asset ? { kind: asset.kind === 'page' ? 'page' : 'figure', url: asset.dataUrl } : null;
}

function savedCover(paper: PaperDocument, assetKey: string): PaperCover | null {
  const token = getActivePreviewToken();
  const url = auth.currentUser
    ? `/api/papers/${encodeURIComponent(paper.id)}/assets/${encodeURIComponent(assetKey)}`
    : token && previewAssetImageUrl(token, paper.id, assetKey);
  return url ? { kind: assetKey === firstPage(paper) ? 'page' : 'figure', url } : null;
}

/** The cover to show, and what to call when its picture turns out to be missing. */
export function useCover(paper: PaperDocument): [PaperCover | null, () => void] {
  const [missing, setMissing] = useState({ paperId: paper.id, count: 0 });
  const count = missing.paperId === paper.id ? missing.count : 0;
  const onMissing = useCallback(() => setMissing({ paperId: paper.id, count: count + 1 }), [count, paper.id]);
  if (paper.isSample) return [pickCover(paper, SAMPLE_PAPER_ASSETS), onMissing];
  // Of a paper that was just added, the library may not have the picture yet
  const fresh = pickCover(paper, freshPictures(paper.id));
  if (fresh) return [fresh, onMissing];
  const key = coverKeys(paper)[count];
  return [key ? savedCover(paper, key) : null, onMissing];
}
