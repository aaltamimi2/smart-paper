import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { Exchange, PaperDocument } from '../types/paper';
import { answerAsText } from '../lib/answer';

interface CopyAnswerProps extends Pick<Exchange, 'answer' | 'sources'> {
  /** The papers it may cite, for links that work for everyone */
  papers?: PaperDocument[];
}

/** Copies an answer with its formulas, and a list of its sources with links. */
export function CopyAnswer({ answer, sources, papers = [] }: CopyAnswerProps) {
  const [state, setState] = useState<'ready' | 'copied' | 'failed'>('ready');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerAsText(answer, sources, papers));
      setState('copied');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('ready'), 2500);
  };
  return (
    <button type="button" className="text-btn" onClick={() => void copy()}>
      {state === 'copied' ? <Check size={15} /> : <Copy size={15} />}
      <span aria-live="polite">{{ ready: 'Copy', copied: 'Copied', failed: 'Copying is blocked' }[state]}</span>
    </button>
  );
}
