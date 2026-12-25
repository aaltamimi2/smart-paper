import { useId, useState } from 'react';
import { ChevronRight, Loader2, Search } from 'lucide-react';
import type { Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import { STAGES } from '../../lib/research/found';
import { go } from '../../lib/route';
import type { DeepResearch } from '../../lib/research/useResearch';
import './research.css';

const LISTED = 6;

interface ResearchFormProps {
  research: DeepResearch;
  from: { paperId?: string; projectId?: string };
  /** Questions to begin with */
  ideas?: string[];
  /** What the reader should know before asking */
  hint?: string;
  /** Whether there is a key for a language model */
  canAsk: boolean;
  onOpenSettings: () => void;
  onStarted?: (run: Research) => void;
}

/** Where the reader says what to look for, with the searches they made before. */
export function ResearchForm({ research, from, ideas = [], hint, canAsk, onOpenSettings, onStarted }: ResearchFormProps) {
  const [typed, setTyped] = useState('');
  const [isSending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const label = useId();
  const question = typed.trim();

  const send = async (words: string) => {
    if (!words || isSending) return;
    setSending(true);
    setProblem('');
    try {
      const run = await research.start(words, from);
      setTyped('');
      onStarted?.(run);
    } catch (err) {
      setProblem((err as { status?: number }).status ? (err as Error).message : 'The search could not begin. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  if (!research.enabled) return <p className="quiet">Sign in to search the literature and add what you find to your library.</p>;
  if (!canAsk) {
    return (
      <p className="quiet">
        Searching needs a key for a language model.{' '}
        <button type="button" className="text-btn" onClick={onOpenSettings}>
          Open Settings
        </button>
      </p>
    );
  }
  return (
    <div className="rs-form">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(question);
        }}
      >
        <label htmlFor={label}>What are you looking for?</label>
        <div className="rs-field">
          <textarea
            id={label}
            rows={2}
            maxLength={1000}
            value={typed}
            placeholder="A question, a claim to check or a method"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void send(question);
            }}
          />
          <button type="submit" className="round-btn round-accent" disabled={!question || isSending} aria-label="Search">
            {isSending ? <Loader2 size={18} className="spin" /> : <Search size={18} />}
          </button>
        </div>
      </form>
      {hint && <p className="quiet">{hint}</p>}
      {ideas.length > 0 && (
        <div className="rs-ideas">
          {ideas.map((idea) => (
            <button key={idea} type="button" className="tag" disabled={isSending} onClick={() => void send(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      {problem && (
        <p className="rs-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** How far a search is, in a few words */
export function stateOf(run: Research, problem?: string): string {
  if (problem) return 'Stopped';
  if (run.isDone) return run.result ? `${plural(run.result.papers.length, 'paper')} found` : '';
  return `${STAGES[run.progress?.stage ?? 'plan']}…`;
}

/** The latest searches, those made from the same paper or project first */
export function ResearchList({ research, from }: Pick<ResearchFormProps, 'research' | 'from'>) {
  const isFromHere = (r: Research) => Boolean((from.paperId && r.paperId === from.paperId) || (from.projectId && r.projectId === from.projectId));
  const { runs, status, reload, problems } = research;
  if (status === 'error') {
    return (
      <p className="quiet">
        Your earlier searches could not be loaded.{' '}
        <button type="button" className="text-btn" onClick={reload}>
          Try again
        </button>
      </p>
    );
  }
  const listed = [...runs.filter(isFromHere), ...runs.filter((r) => !isFromHere(r))].slice(0, LISTED);
  if (!listed.length) return null;
  return (
    <ul className="rs-list" aria-label="Your searches">
      {listed.map((run) => (
        <li key={run.id}>
          <button type="button" onClick={() => go({ screen: 'research', researchId: run.id })}>
            <span className="rs-list-text">
              <span>{run.question}</span>
              <span className="quiet" aria-live="polite">
                {stateOf(run, problems[run.id])}
              </span>
            </span>
            {run.isDone || problems[run.id] ? <ChevronRight size={18} /> : <Loader2 size={18} className="spin" />}
          </button>
        </li>
      ))}
    </ul>
  );
}
