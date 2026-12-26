import { X } from 'lucide-react';
import type { Research } from '../../types/research';
import type { DeepResearch } from '../../lib/research/useResearch';
import { useSeenFor } from '../../lib/useSeenFor';
import { outcomeOf } from './ResearchNotice';

const FINISHED_STAYS_MS = 20_000;

/** Says in the play bar that a search is finished. */
export function ResearchStrip({ research, onShow }: { research: DeepResearch; onShow: (run: Research) => void }) {
  const { finished, dismiss } = research;
  useSeenFor(FINISHED_STAYS_MS, dismiss, finished);
  if (!finished?.result) return null;
  const show = () => {
    dismiss();
    onShow(finished);
  };
  return (
    <div className="rd-notice is-news" role="status">
      <button type="button" className="rd-news-words" onClick={show}>
        <strong>{outcomeOf(finished)}</strong>
        <span>{finished.question}</span>
      </button>
      <button type="button" className="rd-news-undo" onClick={show}>
        Show
      </button>
      <button type="button" onClick={dismiss} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  );
}
