import { X } from 'lucide-react';
import type { Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import type { DeepResearch } from '../../lib/research/useResearch';
import { useSeenFor } from '../../lib/useSeenFor';
import { go } from '../../lib/route';

const STAYS_MS = 20_000;

/** What a finished search came to, in two or three words */
export const outcomeOf = ({ result }: Research) => (result?.papers.length ? `${plural(result.papers.length, 'paper')} found` : 'No papers found');

/** Says on every screen but an open paper, which has its own place for it, that a search is finished. */
export function ResearchNotice({ research: { finished, dismiss } }: { research: DeepResearch }) {
  useSeenFor(STAYS_MS, dismiss, finished);
  if (!finished?.result) return null;
  const show = () => {
    dismiss();
    go({ screen: 'research', researchId: finished.id });
  };
  return (
    <section className="finish-strip on-site" role="status" aria-label="Finished search">
      <button type="button" className="finish-strip-text" onClick={show}>
        <span className="quiet">{outcomeOf(finished)}</span>
        <strong className="one-line">{finished.question}</strong>
      </button>
      <button type="button" className="btn btn-sm" onClick={show}>
        Show
      </button>
      <button type="button" className="round-btn" onClick={dismiss} aria-label="Dismiss">
        <X size={18} />
      </button>
    </section>
  );
}
