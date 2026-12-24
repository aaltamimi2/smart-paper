import { useEffect, useRef } from 'react';
import type { PaperDocument } from '../types/paper';
import { importTools } from '../parts';
import { NoFileError, type OldPaperFile } from './oldTables';
import { updatePaperReading } from './paperStore';
import { hasPages } from './paperView';
import { doisOf, findPublished } from './published';

const FIRST_WAIT_MS = 5000;
const BETWEEN_MS = 1500;

interface Options {
  /** Only in the reader's own library */
  enabled: boolean;
  papers: PaperDocument[];
  isPlaying: () => boolean;
  getIdToken: () => Promise<string>;
  download: (paper: PaperDocument) => Promise<OldPaperFile>;
}

/** Resolves to undefined when this device can't tell and another one may. */
async function lookUp(paper: PaperDocument, { getIdToken, download }: Options): Promise<string | undefined> {
  const idToken = await getIdToken();
  const found = await findPublished(paper, doisOf(paper), idToken);
  if (found || paper.sourceType === 'arxiv' || /^PMC\d+$/i.test(paper.sourceRef)) return found;
  // The DOI at the foot of a first page is not in the text that is kept, so the file is needed. A phone may be on mobile data.
  if (!window.matchMedia('(pointer: fine)').matches) return undefined;
  try {
    const [{ pdfBytes }, { firstDois }] = await Promise.all([download(paper), importTools()]);
    return await findPublished(paper, await firstDois(pdfBytes), idToken);
  } catch (err) {
    if (err instanceof NoFileError) return '';
    throw err;
  }
}

/** Finds out when the papers of the library were published, for those that were added before it was kept. */
export function usePublished(options: Options): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    if (!options.enabled) return;
    let timer = 0;
    let stopped = false;
    /** Each paper is tried once a visit */
    const tried = new Set<string>();
    const next = async () => {
      const { papers, isPlaying } = latest.current;
      const paper = papers.find((p) => p.publishedOn === undefined && !p.isSample && hasPages(p) && !tried.has(p.id));
      if (paper && !document.hidden && !isPlaying()) {
        tried.add(paper.id);
        try {
          const publishedOn = await lookUp(paper, latest.current);
          if (publishedOn !== undefined && !stopped) await updatePaperReading(paper.id, { publishedOn });
        } catch (err) {
          console.warn('It could not be found out yet when a paper was published', err);
        }
      }
      if (!stopped) timer = window.setTimeout(next, BETWEEN_MS);
    };
    timer = window.setTimeout(next, FIRST_WAIT_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [options.enabled]);
}
