import { useState } from 'react';
import { BookOpen, ChevronRight, Files, Loader2, TextSearch, X } from 'lucide-react';
import type { Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import { STAGES } from '../../lib/research/found';
import type { AskMode, Literature } from '../../lib/research/literature';
import { go } from '../../lib/route';
import '../chat.css';
import './research.css';

interface ModeSwitchProps {
  /** What is open */
  here: string;
  /** Questions are about the papers of a search now, and not about what is open */
  isFound: boolean;
  mode: AskMode;
  onChange: (mode: AskMode) => void;
}

/** In the chat's field: whether a question is about what the reader has or goes to the literature. The reader always says. */
export function ModeSwitch({ here, isFound, mode, onChange }: ModeSwitchProps) {
  return (
    <div className="ask-mode" role="group" aria-label="Where to look for the answer">
      <button type="button" aria-pressed={mode === 'here'} onClick={() => onChange('here')}>
        {isFound ? <Files size={15} /> : <BookOpen size={15} />}
        {isFound ? 'Found papers' : here}
      </button>
      <button type="button" aria-pressed={mode === 'deep'} onClick={() => onChange('deep')}>
        <TextSearch size={15} />
        Deep research
      </button>
    </div>
  );
}

/** Says in the chat's field that the next question is about the papers of a search */
export function AboutFound({ count, onDrop }: { count: number; onDrop: () => void }) {
  return (
    <div className="ask-about-found">
      <span>{count === 1 ? 'About this paper it found' : `About these ${count} papers`}</span>
      <button type="button" onClick={onDrop} aria-label="Ask without the papers found" title="Ask without the papers found">
        <X size={15} />
      </button>
    </div>
  );
}

interface DeepStartProps {
  literature: Literature;
  from: { paperId?: string; projectId?: string };
  /** Questions to begin with */
  ideas: string[];
  /** What the reader should know before asking */
  hint?: string;
  /** The searches that the chat shows already */
  shown: string[];
  /** Nothing was asked yet. Later on the chat doesn't say again what a search does. */
  isFirst: boolean;
  onAsk: (question: string) => void;
}

/** What the chat says before a search: what it does, questions to begin with, and the searches made before. */
export function DeepStart({ literature, from, ideas, hint, shown, isFirst, onAsk }: DeepStartProps) {
  if (!literature.canAsk) {
    return (
      <div className="pb-empty rs-start">
        <p>
          Searching needs a key for a language model.{' '}
          <button type="button" className="text-btn" onClick={literature.onOpenSettings}>
            Open Settings
          </button>
        </p>
      </div>
    );
  }
  return (
    <>
      {isFirst && (
        <div className="pb-empty rs-start">
          <p>
            Finds papers in Europe PMC, arXiv and Crossref, and knows which ones you have. It takes one to two minutes and less than 1 cent. {hint}
          </p>
          {ideas.map((idea) => (
            <button key={idea} type="button" onClick={() => onAsk(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      <ResearchList literature={literature} from={from} shown={shown} />
    </>
  );
}

/** How far a search is, in a few words */
function stateOf(run: Research, problem?: string): string {
  if (problem) return 'Stopped';
  if (run.isDone) return run.result ? `${plural(run.result.papers.length, 'paper')} found` : '';
  return `${STAGES[run.progress?.stage ?? 'plan']}…`;
}

const LISTED = 4;

/** The searches made before, those from the same paper or project first */
function ResearchList({ literature, from, shown }: Pick<DeepStartProps, 'literature' | 'from' | 'shown'>) {
  const { runs, status, reload, problems } = literature.research;
  const [isWhole, setWhole] = useState(false);
  if (status === 'error') {
    return (
      <p className="pb-note">
        Your earlier searches could not be loaded.{' '}
        <button type="button" className="text-btn" onClick={reload}>
          Try again
        </button>
      </p>
    );
  }
  const isFromHere = (r: Research) => Boolean((from.paperId && r.paperId === from.paperId) || (from.projectId && r.projectId === from.projectId));
  const others = runs.filter((r) => !shown.includes(r.id));
  const listed = [...others.filter(isFromHere), ...others.filter((r) => !isFromHere(r))];
  if (!listed.length) return null;
  return (
    <section className="rs-earlier" aria-label="Earlier searches">
      <h3>Earlier searches</h3>
      <ul className="rs-list">
        {listed.slice(0, isWhole ? undefined : LISTED).map((run) => (
          <li key={run.id}>
            <button type="button" onClick={() => go({ screen: 'research', researchId: run.id })}>
              <span className="rs-list-text">
                <span>{run.question}</span>
                <span className="quiet">{stateOf(run, problems[run.id])}</span>
              </span>
              {run.isDone || problems[run.id] ? <ChevronRight size={18} /> : <Loader2 size={18} className="spin" />}
            </button>
          </li>
        ))}
      </ul>
      {listed.length > LISTED && !isWhole && (
        <button type="button" className="text-btn" onClick={() => setWhole(true)}>
          Show all {listed.length}
        </button>
      )}
    </section>
  );
}
