import { useCallback, useRef, useState } from 'react';
import type { PaperAssetRecord, PaperDocument } from '../../types/paper';
import { importTools } from '../../parts';
import { NoFileError } from '../oldTables';
import { saveReadAgain, type ReadAgainAnswer } from '../paperStore';

export type ReadAgainState =
  | { step: 'working'; label: string; percent: number }
  /** The file it was read from was never kept */
  | { step: 'needsFile' }
  | { step: 'failed'; why: string; needsFile: boolean }
  | ({ step: 'done' } & Pick<ReadAgainAnswer, 'lostNotes' | 'lostFilm'>);

type Progress = (progress: { label: string; percent: number }) => void;

interface Options {
  /** Reads the file of a paper, or the one the reader chose for it, as if it were added today */
  read: (paper: PaperDocument, file: File | undefined, onProgress: Progress) => Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }>;
  /** Called just before the new text takes the place of the old one */
  onSaving: () => void;
  onSaved: (paper: PaperDocument, file: File | undefined) => void;
}

export interface ReadAgain {
  of: (paperId: string) => ReadAgainState | undefined;
  isWorking: boolean;
  start: (paper: PaperDocument, file?: File) => void;
  dismiss: (paperId: string) => void;
}

/** Reads papers again whose text is from an older version of the app. It goes on while other pages are open. */
export function useReadAgain(options: Options): ReadAgain {
  const [states, setStates] = useState<Record<string, ReadAgainState>>({});
  const latest = useRef(options);
  latest.current = options;
  const working = useRef(new Set<string>());

  const start = useCallback(async (paper: PaperDocument, file?: File) => {
    if (working.current.has(paper.id)) return;
    working.current.add(paper.id);
    const show = (state: ReadAgainState) => setStates((all) => ({ ...all, [paper.id]: state }));
    show({ step: 'working', label: file ? 'Opening the file' : 'Getting the paper', percent: 0 });
    const { nextEdition, OtherPaperError } = await importTools().catch(() => ({ nextEdition: null, OtherPaperError: null }));
    try {
      if (!nextEdition) throw new Error('There is no connection.');
      const read = await latest.current.read(paper, file, ({ label, percent }) => show({ step: 'working', label, percent: Math.min(95, percent) }));
      const next = nextEdition(paper, read.paper, read.assets);
      show({ step: 'working', label: 'Finding your spot and notes', percent: 96 });
      latest.current.onSaving();
      const { paper: saved, lostNotes, lostFilm } = await saveReadAgain(next);
      show({ step: 'done', lostNotes, lostFilm });
      latest.current.onSaved(saved, file);
    } catch (err) {
      if (err instanceof NoFileError) show({ step: 'needsFile' });
      else {
        console.warn('Reading the paper again failed', err);
        const why = !navigator.onLine ? 'There is no connection.' : err instanceof Error ? err.message : 'The file could not be read.';
        show({ step: 'failed', why, needsFile: Boolean(OtherPaperError && err instanceof OtherPaperError) || Boolean(file) });
      }
    } finally {
      working.current.delete(paper.id);
    }
  }, []);

  const dismiss = useCallback((paperId: string) => setStates(({ [paperId]: _, ...rest }) => rest), []);
  return {
    of: (paperId) => states[paperId],
    isWorking: Object.values(states).some((s) => s.step === 'working'),
    start: (paper, file) => void start(paper, file),
    dismiss,
  };
}
