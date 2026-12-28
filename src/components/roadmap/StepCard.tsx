import type { ReactNode } from 'react';
import { BookOpen, Check, ExternalLink, SkipForward, Undo2, Waypoints } from 'lucide-react';
import type { PaperDocument, Project } from '../../types/paper';
import type { Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import { hasReferences } from '../../lib/references/branch';
import type { FoundPapers } from '../../lib/research/useFoundPapers';
import { authorsOf, linkOfStep, titleOf, type StepView } from '../../lib/roadmap/steps';
import { go } from '../../lib/route';
import { AnswerText } from '../AnswerText';
import { Prose } from '../Prose';
import { AddFoot } from '../research/FoundActions';
import { Authors } from '../site/Authors';
import { usePaperPlayback } from '../site/nowPlaying';
import { PlayIcon, timeLabel } from '../site/PaperCard';
import { QueueToggle } from '../site/queue';

export interface StepActions {
  run: Research;
  project: Project | null;
  found: FoundPapers;
  /** Says that a paper was read, or takes that back */
  onTick: (view: StepView) => void;
  onSkip: (view: StepView, isSkipped: boolean) => void;
}

interface StepCardProps extends StepActions {
  view: StepView;
  /** Where it stands, such as "Next up" */
  eyebrow: ReactNode;
}

/** One paper of a roadmap: why it is on the list, and the ways to read it, tick it off or leave it for later */
export function StepCard({ view, eyebrow, run, project, found, onTick, onSkip }: StepCardProps) {
  const { step, owned, isDone } = view;
  const { url, label } = linkOfStep(view);
  const authors = authorsOf(view);
  const facts = [step.year ?? view.found.year, step.venue ?? view.found.venue, view.found.citations && plural(view.found.citations, 'citation')];
  return (
    <article className="card rm-card" aria-label={titleOf(step)}>
      <div className="rm-eyebrow">{eyebrow}</div>
      {step.headline && (
        <p className="rm-headline">
          <Prose text={step.headline} />
        </p>
      )}
      <h2>
        <Prose text={titleOf(step)} />
      </h2>
      <div className="rm-facts">
        {authors && <Authors authors={authors} keep={3} />}
        <p className="quiet">{facts.filter(Boolean).join(' · ')}</p>
      </div>
      {step.why && <AnswerText answer={step.why} />}
      <div className="rs-foot">
        {owned ? <OwnedActions paper={owned} /> : <AddFoot run={run} paper={view.found} project={project} found={found} />}
        {!owned && (
          <a className="rs-link" href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} />
            {label}
          </a>
        )}
      </div>
      <div className="rm-said">
        <button type="button" className={`btn${isDone ? ' is-done' : ''}`} aria-pressed={isDone} onClick={() => onTick(view)}>
          <Check size={18} />
          {isDone ? 'Read' : 'Mark as read'}
        </button>
        {!isDone && (
          <button type="button" className="btn" onClick={() => onSkip(view, !step.isSkipped)}>
            {step.isSkipped ? <Undo2 size={18} /> : <SkipForward size={18} />}
            {step.isSkipped ? 'Don’t skip' : 'Skip'}
          </button>
        )}
      </div>
    </article>
  );
}

function OwnedActions({ paper }: { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => playback.onListen(paper)}>
        <PlayIcon playing={playback.isPlaying} size={18} />
        {playback.isPlaying ? 'Pause' : `${playback.state === 'started' ? 'Resume' : 'Listen'}, ${timeLabel(paper, playback)}`}
      </button>
      <button type="button" className="btn" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
        <BookOpen size={18} />
        Open
      </button>
      {hasReferences(paper) && (
        <button type="button" className="btn" onClick={() => go({ screen: 'references', paperId: paper.id })}>
          <Waypoints size={18} />
          References
        </button>
      )}
      <QueueToggle paper={paper} />
    </>
  );
}
