import { useRef } from 'react';
import { FileUp, Loader2, RotateCcw, Text } from 'lucide-react';
import type { ReaderLook } from './ReaderToolbar';
import type { SheetsState } from './useSheets';
import './sheets.css';

interface SheetsWaitProps {
  state: Exclude<SheetsState, { step: 'ready' }>;
  look: ReaderLook;
  onRetry: () => void;
  onChoose: (file: File) => void;
  onReadText: () => void;
}

/** Stands in place of the pages until they are there, with the way back to the text. */
export function SheetsWait({ state, look, onRetry, onChoose, onReadText }: SheetsWaitProps) {
  const field = useRef<HTMLInputElement | null>(null);
  return (
    <div className="rd-frame has-sheets" data-theme={look.theme}>
      <div className="pl-wait" role={state.step === 'opening' ? 'status' : 'alert'}>
        {state.step === 'opening' && (
          <>
            <Loader2 size={26} className="spin" />
            <p>Opening the PDF…</p>
          </>
        )}
        {state.step === 'needsFile' && (
          <>
            <h2>{state.why ?? 'Smart Paper doesn’t have the PDF of this paper'}</h2>
            <p>Choose its PDF, and the paper is shown on its own pages. It is kept with the paper, so you do this once.</p>
          </>
        )}
        {state.step === 'failed' && (
          <>
            <h2>The PDF could not be opened</h2>
            <p>{state.why}</p>
          </>
        )}
        <div>
          {state.step === 'needsFile' && (
            <button type="button" className="btn btn-primary" onClick={() => field.current?.click()}>
              <FileUp size={18} />
              Choose the PDF
            </button>
          )}
          {state.step === 'failed' && (
            <button type="button" className="btn btn-primary" onClick={onRetry}>
              <RotateCcw size={18} />
              Try again
            </button>
          )}
          <button type="button" className="btn" onClick={onReadText}>
            <Text size={18} />
            Read the text
          </button>
        </div>
        <input
          ref={field}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onChoose(file);
          }}
        />
      </div>
    </div>
  );
}
