import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import type { DeepResearch } from '../../lib/research/useResearch';

const FINISHED_STAYS_MS = 20_000;

/** Says in the play bar that a search is finished. */
export function ResearchStrip({ research, onShow }: { research: DeepResearch; onShow: (run: Research) => void }) {
  const { finished, dismiss } = research;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(dismiss, FINISHED_STAYS_MS);
    return () => window.clearTimeout(timer);
  }, [dismiss, finished]);
  if (!finished?.result) return null;
  const count = finished.result.papers.length;
  const show = () => {
    dismiss();
    onShow(finished);
  };
  return (
    <div className="rd-notice is-news" role="status">
      <button type="button" className="rd-news-words" onClick={show}>
        <strong>{count ? `${plural(count, 'paper')} found` : 'No papers found'}</strong>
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
