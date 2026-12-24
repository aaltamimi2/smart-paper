import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperAssetRecord, PaperDocument } from '../types/paper';
import { figureKeys, pageKeys } from './pictureKeys';
import { loadPictures, savePictures, type PictureMap, type PictureProblem } from './pictures';
import { SAMPLE_PAPER_ASSETS } from './samplePaper';

export interface PaperPictures {
  pictures: PictureMap;
  status: 'loading' | 'restoring' | 'ready' | 'incomplete';
  problem: PictureProblem | null;
  retry: () => void;
}

interface Options {
  userId: string | null;
  previewToken: string | null;
  /** Page pictures too, which only the video shows */
  withPages?: boolean;
  /** Cuts the pictures out of the paper's own PDF again. Gives none when it can't be downloaded. */
  restore?: (paper: PaperDocument) => Promise<PaperAssetRecord[]>;
}

/** Pictures of a paper that was just imported, so it can be read before they are stored anywhere. */
let fresh: { paperId: string; pictures: PictureMap } | null = null;

export function setFreshPictures(paperId: string, pictures: PaperAssetRecord[]): void {
  fresh = { paperId, pictures: Object.fromEntries(pictures.map((p) => [p.assetKey, p])) };
}

const NONE: PictureMap = {};

export function usePaperPictures(paper: PaperDocument | null, options: Options): PaperPictures {
  const { userId, previewToken, withPages = false } = options;
  const [state, setState] = useState<{ paperId: string } & Omit<PaperPictures, 'retry'>>();
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ paper, state, restore: options.restore });
  latest.current = { paper, state, restore: options.restore };
  const paperId = paper?.id;

  useEffect(() => {
    const { paper: opened, state: before } = latest.current;
    if (!opened || opened.isSample) return;
    let current = true;
    const known = {
      ...(fresh?.paperId === opened.id ? fresh.pictures : NONE),
      ...(before?.paperId === opened.id ? before.pictures : NONE),
    };
    const have = new Set(Object.keys(known));
    const update = (patch: Partial<PaperPictures>) =>
      current && setState((s) => (s?.paperId === opened.id ? { ...s, ...patch } : s));
    const show = (found: PictureMap) => {
      if (!current) return;
      Object.keys(found).forEach((k) => have.add(k));
      setState((s) => (s?.paperId === opened.id ? { ...s, pictures: { ...s.pictures, ...found } } : s));
    };
    setState({ paperId: opened.id, pictures: known, status: 'loading', problem: null });

    void (async () => {
      const needed = [...figureKeys(opened), ...(withPages ? pageKeys(opened) : [])];
      const { problem } = await loadPictures(opened.id, needed.filter((k) => !have.has(k)), previewToken, show);
      if (!current) return;
      const { restore } = latest.current;
      if (needed.some((k) => !have.has(k)) && restore) {
        update({ status: 'restoring' });
        const restored = (await restore(opened).catch(() => [])).filter((p) => !have.has(p.assetKey));
        // Kept even if another paper was opened in the meantime, so the work isn't done twice
        void savePictures(restored).catch((err) => console.warn('Restored pictures are not saved yet', err));
        show(Object.fromEntries(restored.map((p) => [p.assetKey, p])));
      }
      const complete = needed.every((k) => have.has(k));
      update({ status: complete ? 'ready' : 'incomplete', problem: complete ? null : problem });
    })();
    return () => {
      current = false;
    };
  }, [attempt, paperId, previewToken, userId, withPages]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (paper?.isSample) return { pictures: SAMPLE_PAPER_ASSETS, status: 'ready', problem: null, retry };
  if (!state || state.paperId !== paperId) return { pictures: NONE, status: 'loading', problem: null, retry };
  return { ...state, retry };
}
