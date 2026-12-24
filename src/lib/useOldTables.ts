import { useEffect, useRef } from 'react';
import type { PaperDocument } from '../types/paper';
import { nextWithoutTables, readOldTables, type OldPaperFile } from './oldTables';

const FIRST_WAIT_MS = 8000;
const BETWEEN_MS = 5000;
/** A download that failed may work a little later */
const AFTER_FAILURE_MS = 60_000;

interface Options {
  /** Only in the reader's own library */
  enabled: boolean;
  papers: PaperDocument[];
  openPaperId?: string;
  isPlaying: () => boolean;
  getIdToken: () => Promise<string>;
  download: (paper: PaperDocument) => Promise<OldPaperFile>;
}

/**
 * Reads the tables of papers that were added before tables were read. A computer goes through the whole
 * library. A phone, which may be on mobile data, does it only for the paper that is open.
 */
export function useOldTables(options: Options): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    if (!options.enabled) return;
    let timer = 0;
    let stopped = false;
    const next = async () => {
      const { papers, openPaperId, isPlaying, getIdToken, download } = latest.current;
      const isComputer = window.matchMedia('(pointer: fine)').matches;
      const open = papers.filter((p) => p.id === openPaperId);
      // Reading a page takes the processor away from the voice and its highlighting
      const paper = document.hidden || isPlaying() ? undefined : nextWithoutTables(isComputer ? [...open, ...papers] : open);
      let wait = BETWEEN_MS;
      if (paper) {
        try {
          await readOldTables(paper, await getIdToken(), download);
        } catch (err) {
          console.warn('The tables of an older paper could not be read yet', err);
          wait = AFTER_FAILURE_MS;
        }
      }
      if (!stopped) timer = window.setTimeout(next, wait);
    };
    timer = window.setTimeout(next, FIRST_WAIT_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [options.enabled]);
}
