import { Loader2, X } from 'lucide-react';
import type { Research } from '../../types/research';
import type { FoundPapers } from '../../lib/research/useFoundPapers';
import { go } from '../../lib/route';
import './found.css';

/** Files that were dropped on a list of papers: how far each is, and those that are none of its papers */
export function LooseArrivals({ run, found }: { run: Research; found: FoundPapers }) {
  return found.arrivals
    .filter((a) => a.file && a.id.startsWith(`${run.id} `))
    .map((a) => (
      <p key={a.id} className={`rs-loose${a.failed ? ' has-failed' : ''}`} role="status">
        {!a.failed && !a.label.endsWith('.') && <Loader2 size={16} className="spin" />}
        <span>
          <strong>{a.file}</strong> {a.label}
        </span>
        {a.paperId && (
          <button type="button" className="text-btn" onClick={() => go({ screen: 'paper', paperId: a.paperId! })}>
            Open it
          </button>
        )}
        {a.label.endsWith('.') && (
          <button type="button" className="round-btn" onClick={() => found.dismiss(a.id)} aria-label="Dismiss">
            <X size={16} />
          </button>
        )}
      </p>
    ));
}
