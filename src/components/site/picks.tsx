import { createContext, useContext } from 'react';
import { ChevronRight, Waypoints } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { Picks } from '../../lib/references/usePicks';
import { go } from '../../lib/route';

/** The references that the reader picked, for any screen that shows or changes them. */
export const PicksContext = createContext<Picks>({ enabled: false, of: () => [], change: () => {}, reload: () => {} });

export const useAllPicks = () => useContext(PicksContext);

/** The line on a paper's page that leads to what it cites */
export function ReferencesLine({ paper }: { paper: PaperDocument }) {
  const picks = useAllPicks();
  const count = paper.unread?.filter((u) => u.kind === 'reference').length ?? 0;
  if (!picks.enabled || !count) return null;
  const picked = picks.of(paper.id).length;
  return (
    <button type="button" className="roadmap-line" onClick={() => go({ screen: 'references', paperId: paper.id })}>
      <Waypoints size={18} aria-hidden="true" />
      <span>
        <strong>References</strong> {picked ? `${picked} of ${count} picked to read` : `${count}, on a map and in the order worth reading`}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}

/** The way on from a paper that was just read, to what it cites */
export function ReferencesButton({ paper, onGo }: { paper: PaperDocument; onGo: () => void }) {
  const picks = useAllPicks();
  if (!picks.enabled || !paper.unread?.some((u) => u.kind === 'reference')) return null;
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        onGo();
        go({ screen: 'references', paperId: paper.id });
      }}
    >
      <Waypoints size={18} />
      Read on in its references
    </button>
  );
}
