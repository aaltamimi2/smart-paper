import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperAssetRecord, PaperDocument } from '../types/paper';
import { loadPaperAssets, savePictures } from './paperStore';
import { pictureKeys } from './pictureKeys';
import { fetchPreviewPaperAssets } from './previewClient';
import { SAMPLE_PAPER_ASSETS } from './samplePaper';
import { heldPictures } from './unsavedPictures';

export type PictureMap = Record<string, PaperAssetRecord>;

export interface PaperPictures {
  pictures: PictureMap;
  status: 'loading' | 'restoring' | 'ready' | 'incomplete';
  retry: () => void;
}

interface Options {
  userId: string | null;
  previewToken: string | null;
  /** Cuts the pictures out of the paper's own PDF again. Gives none when it can't be downloaded. */
  restore?: (paper: PaperDocument) => Promise<PaperAssetRecord[]>;
}

const NONE: PictureMap = {};
const byKey = (pictures: PaperAssetRecord[]): PictureMap => Object.fromEntries(pictures.map((p) => [p.assetKey, p]));

/** A figure as an answer shows it */
export type FigureAt = (at: number) => { src: string; label: string } | undefined;

/** Finds the picture of a passage of a paper. */
export const figuresOf = (paper: PaperDocument, { pictures }: PaperPictures): FigureAt => (at) => {
  const segment = paper.segments[at];
  const picture = segment?.assetKey ? pictures[segment.assetKey] : undefined;
  return picture && { src: picture.dataUrl, label: segment.figureLabel || 'Figure' };
};

/** Pictures of a paper that was just imported, so it can be read before they are saved. */
let fresh: { paperId: string; pictures: PictureMap } | null = null;

export function setFreshPictures(paperId: string, pictures: PaperAssetRecord[]): void {
  fresh = { paperId, pictures: byKey(pictures) };
}

export const freshPictures = (paperId: string): PictureMap => (fresh?.paperId === paperId ? fresh.pictures : NONE);

export function usePaperPictures(paper: PaperDocument | null, { userId, previewToken, restore }: Options): PaperPictures {
  const [state, setState] = useState<{ paperId: string; edition?: number } & Omit<PaperPictures, 'retry'>>();
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ paper, restore });
  latest.current = { paper, restore };
  const paperId = paper?.id;
  const edition = paper?.edition;

  useEffect(() => {
    const opened = latest.current.paper;
    if (!opened || opened.isSample) return;
    // Those of a paper that was read again are in the library before its text is
    if (fresh?.paperId === opened.id && !edition) {
      setState({ paperId: opened.id, pictures: fresh.pictures, status: 'ready' });
      return;
    }
    let current = true;
    const needed = pictureKeys(opened);
    let found: PictureMap = {};
    const show = (more: PictureMap, status?: PaperPictures['status']) => {
      found = { ...found, ...more };
      const complete = needed.every((k) => found[k]);
      if (current) setState({ paperId: opened.id, edition, pictures: found, status: complete ? 'ready' : (status ?? 'incomplete') });
    };
    show({}, 'loading');

    void (async () => {
      const saved = userId
        ? loadPaperAssets(userId, opened.id)
        : previewToken
          ? fetchPreviewPaperAssets(previewToken, opened.id)
          : Promise.resolve(NONE);
      const [library, held] = await Promise.all([
        saved.catch((err) => {
          console.error('The list of pictures could not be loaded', err);
          return null;
        }),
        userId ? heldPictures(opened.id) : [],
      ]);
      if (!current) return;
      const canRestore = Boolean(latest.current.restore);
      show({ ...byKey(held), ...library }, canRestore ? 'restoring' : 'incomplete');
      if (!latest.current.restore || needed.every((k) => found[k])) return;

      const restored = (await latest.current.restore(opened).catch((err) => {
        console.warn('Missing pictures could not be restored', err);
        return [];
      })).filter((p) => !found[p.assetKey]);
      show(byKey(restored));
      // Without the library's list, there is no telling which pictures it lacks
      if (library) await savePictures(restored).catch((err) => console.warn('Restored pictures are not all saved yet', err));
    })();
    return () => {
      current = false;
    };
  }, [attempt, edition, paperId, previewToken, userId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (paper?.isSample) return { pictures: SAMPLE_PAPER_ASSETS, status: 'ready', retry };
  if (!state || state.paperId !== paperId || state.edition !== edition) return { pictures: NONE, status: 'loading', retry };
  return { ...state, retry };
}
