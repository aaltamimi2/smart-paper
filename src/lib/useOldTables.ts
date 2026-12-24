import { useEffect, useRef } from 'react';
import type { PaperDocument } from '../types/paper';
import { nextWithoutTables, readOldTables, type OldPaperFile } from './oldTables';

/** Between two pieces of the work, so that the page stays quick to scroll and tap */
const REST_MS = 12;
const WHILE_PLAYING_MS = 1000;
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
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    // Reading a page takes the processor away from the voice and its highlighting
    const rest = async () => {
      await wait(REST_MS);
      while (latest.current.isPlaying()) await wait(WHILE_PLAYING_MS);
    };
    const next = async () => {
      const { papers, openPaperId, isPlaying, getIdToken, download } = latest.current;
      const isComputer = window.matchMedia('(pointer: fine)').matches;
      const open = papers.filter((p) => p.id === openPaperId);
      const paper = document.hidden || isPlaying() ? undefined : nextWithoutTables(isComputer ? [...open, ...papers] : open);
      let pause = BETWEEN_MS;
      if (paper) {
        try {
          await readOldTables(paper, await getIdToken(), download, rest);
        } catch (err) {
          console.warn('The tables of an older paper could not be read yet', err);
          pause = AFTER_FAILURE_MS;
        }
      }
      if (!stopped) timer = window.setTimeout(next, pause);
    };
    timer = window.setTimeout(next, FIRST_WAIT_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [options.enabled]);
}
