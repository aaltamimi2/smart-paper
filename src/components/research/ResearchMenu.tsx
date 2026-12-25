import { useEffect } from 'react';
import { TextSearch, X } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { hasPages, plural } from '../../lib/paperView';
import type { DeepResearch } from '../../lib/research/useResearch';
import { go } from '../../lib/route';
import { useDismiss } from '../useDismiss';
import { ResearchForm, ResearchList } from './ResearchForm';

const IDEAS = ['Newer work that builds on this paper', 'Papers that disagree with its claims', 'Reviews of its topic'];
const FINISHED_STAYS_MS = 20_000;

/** What the open paper shows of the searches, or nothing to say */
export function researchNews({ runs, problems, finished }: DeepResearch, paperId: string): 'is-busy' | 'has-problem' | undefined {
  const own = runs.filter((r) => r.paperId === paperId && !r.isDone);
  if (own.some((r) => problems[r.id])) return 'has-problem';
  return own.length || finished?.paperId === paperId ? 'is-busy' : undefined;
}

/** Leads to the menu from the reader's own, where the bar has no room for the button */
export function ResearchRow({ research, paperId, onOpen }: { research: DeepResearch; paperId: string; onOpen: () => void }) {
  const news = researchNews(research, paperId);
  return (
    <button type="button" className="vd-row" onClick={onOpen}>
      <TextSearch size={18} />
      Deep research
      <small>{news === 'has-problem' ? 'Stopped' : news ? 'Searching' : ''}</small>
    </button>
  );
}

interface ResearchMenuProps {
  research: DeepResearch;
  paper: PaperDocument;
  isOpen: boolean;
  onOpen: (isOpen: boolean) => void;
  /** False where a row of the reader's menu leads here */
  hasButton: boolean;
  canAsk: boolean;
  onOpenSettings: () => void;
}

/** The button that looks for literature from an open paper. The search goes on while the reader reads. */
export function ResearchMenu({ research, paper, isOpen, onOpen, hasButton, canAsk, onOpenSettings }: ResearchMenuProps) {
  const root = useDismiss<HTMLDivElement>(isOpen, () => onOpen(false));
  const news = researchNews(research, paper.id);
  const from = paper.isSample ? {} : { paperId: paper.id };
  // The archives never hear of the reader's own documents, so "this paper" would mean nothing to them
  const isKnown = hasPages(paper) && !paper.isSample;
  return (
    <div className={hasButton ? 'labs' : 'labs is-in-menu'} ref={root}>
      {hasButton && (
        <button
          type="button"
          className={`rd-round rd-worded${news ? ` has-news ${news}` : ''}`}
          aria-expanded={isOpen}
          aria-label="Deep research"
          title="Deep research"
          onClick={() => onOpen(!isOpen)}
        >
          <TextSearch size={19} />
          Research
        </button>
      )}
      {isOpen && (
        <div className="labs-menu rs-menu" role="group" aria-label="Deep research">
          <strong className="rs-menu-title">Deep research</strong>
          <ResearchForm
            {...{ research, from, canAsk, onOpenSettings }}
            ideas={isKnown ? IDEAS : []}
            hint={hasPages(paper) ? undefined : 'This is your own document, so only your question goes to the archives.'}
          />
          <ResearchList research={research} from={from} />
          <p className="quiet rs-fine">It takes one to two minutes and less than 1 cent of your AI credit. You can read on meanwhile.</p>
        </div>
      )}
    </div>
  );
}

/** Says in the play bar that a search is finished. */
export function ResearchStrip({ research }: { research: DeepResearch }) {
  const { finished, dismiss } = research;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(dismiss, FINISHED_STAYS_MS);
    return () => window.clearTimeout(timer);
  }, [dismiss, finished]);
  if (!finished?.result) return null;
  const count = finished.result.papers.length;
  return (
    <div className="rd-notice is-news" role="status">
      <button type="button" className="rd-news-words" onClick={() => go({ screen: 'research', researchId: finished.id })}>
        <strong>{count ? `${plural(count, 'paper')} found` : 'No papers found'}</strong>
        <span>{finished.question}</span>
      </button>
      <button type="button" className="rd-news-undo" onClick={() => go({ screen: 'research', researchId: finished.id })}>
        Show
      </button>
      <button type="button" onClick={dismiss} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  );
}
