import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { NoFileError } from '../../lib/oldTables';
import { keepPdf, keptPdf } from '../../lib/sheets/keptPdfs';
import type { Sheets } from '../../lib/sheets/openSheets';
import { importTools } from '../../parts';

/** Where the PDF of the open paper comes from */
export interface PdfSource {
  /** Fails with a NoFileError when nobody has it */
  get: () => Promise<ArrayBuffer>;
  /** Keeps a file that the reader chose, for the next time and for their other devices */
  keep: (file: File) => void;
}

export type SheetsState =
  | { step: 'opening' }
  | { step: 'ready'; sheets: Sheets }
  /** `why` is missing where there just is no file yet */
  | { step: 'needsFile'; why?: string }
  | { step: 'failed'; why: string };

const nameOf = (err: unknown) => (err instanceof Error ? err.name : '');

/** The pages of the open paper's PDF, from when they are first wanted. They stay at hand while the paper is open. */
export function useSheets(paper: PaperDocument, source: PdfSource | null, isWanted: boolean) {
  const [state, setState] = useState<SheetsState>({ step: 'opening' });
  const [attempt, setAttempt] = useState<{ file?: File }>({});
  const latest = useRef({ paper, source });
  latest.current = { paper, source };
  // Once they are there, the text can be shown in between without opening them again
  const [isAsked, setAsked] = useState(isWanted);
  if (isWanted && !isAsked) setAsked(true);
  const { id, segments, sourceRef } = paper;
  const isOn = isAsked && source !== null;

  useEffect(() => {
    if (!isOn) return;
    let isGone = false;
    let sheets: Sheets | null = null;
    const { file } = attempt;
    const open = async () => {
      setState({ step: 'opening' });
      const { paper, source } = latest.current;
      try {
        const kept = file ? null : await keptPdf(id, sourceRef);
        const bytes = kept ?? (await (file ? file.arrayBuffer() : source!.get()));
        if (isGone) return;
        const opened = await (await importTools()).openSheets(paper, bytes);
        if (isGone) return opened.close();
        sheets = opened;
        setState({ step: 'ready', sheets });
        void keepPdf(id, sourceRef, bytes);
        if (file) source!.keep(file);
      } catch (err) {
        if (isGone) return;
        if (err instanceof NoFileError) return setState({ step: 'needsFile' });
        console.warn('The PDF could not be shown', err);
        // What was wrong with this file can be right with another
        if (file || nameOf(err) === 'OtherPdfError') setState({ step: 'needsFile', why: (err as Error).message });
        else setState({ step: 'failed', why: navigator.onLine ? (err as Error).message : 'You are offline, and this PDF isn’t on this device yet.' });
      }
    };
    void open();
    return () => {
      isGone = true;
      sheets?.close();
    };
  }, [attempt, id, isOn, segments, sourceRef]);

  const retry = useCallback(() => setAttempt({}), []);
  const choose = useCallback((file: File) => setAttempt({ file }), []);
  return { state, retry, choose };
}
