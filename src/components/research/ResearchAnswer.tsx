import { useEffect, useMemo, type ReactNode } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import type { ExchangeSource } from '../../types/paper';
import type { FoundPaper, Research } from '../../types/research';
import { plural } from '../../lib/paperView';
import { foundSources, linkOf, ownedAs, ROLES, STAGES } from '../../lib/research/found';
import type { Literature, Turn } from '../../lib/research/literature';
import { go } from '../../lib/route';
import { AnswerText } from '../AnswerText';
import { Prose } from '../Prose';
import { AddFoot, OwnedFoot } from './FoundActions';
import '../chat.css';
import './research.css';

/** Papers that stand in the chat itself. The page of the search has them all. */
const MOST_HERE = 3;

interface ResearchAnswerProps {
  run: Research;
  exchange: Turn['exchange'];
  literature: Literature;
  /** Whether the chat is open. What was found is only fetched then. */
  isShown: boolean;
  onOpenSource: (source: ExchangeSource) => void;
  /** Further buttons below it */
  children?: ReactNode;
}

/** A search of the literature in a chat: how far it is, then its summary and the papers that matter most. */
export function ResearchAnswer({ run, exchange, literature, isShown, onOpenSource, children }: ResearchAnswerProps) {
  const { research, papers } = literature;
  const { load } = research;
  const { result } = run;
  const isMissing = run.isDone && !result;
  useEffect(() => {
    // The summary is there without it, and so is the way to the page
    if (isShown && isMissing) load(run.id).catch((err) => console.warn('A search could not be loaded', err));
  }, [isMissing, isShown, load, run.id]);
  const sources = useMemo(() => (result ? foundSources(papers, run) : exchange?.sources), [exchange?.sources, papers, result, run]);

  if (!run.isDone) return <Going run={run} literature={literature}>{children}</Going>;
  const count = result?.papers.length ?? exchange?.sources?.length ?? 0;
  const top = result?.papers.slice(0, MOST_HERE) ?? [];
  const project = literature.projectFor(run);
  const isAnyNew = top.some((paper) => !ownedAs(papers, run, paper));
  const seeAll = () => go({ screen: 'research', researchId: run.id });
  return (
    <div className="pb-answer rs-here">
      <AnswerText answer={result?.answer ?? exchange?.answer ?? ''} sources={sources} onOpenSource={onOpenSource} hideSources />
      {isAnyNew && <p className="rs-where">What you add goes into {project ? `your library and “${project.name}”` : 'your library'}.</p>}
      {top.length > 0 && (
        <ul className="rs-briefs" aria-label="The papers that matter most">
          {top.map((paper, i) => (
            <Brief key={paper.key} {...{ run, paper, literature }} number={i + 1} />
          ))}
        </ul>
      )}
      <div className="pb-answer-foot">
        {(count > 0 || !result) && (
          <button type="button" className="btn btn-sm" onClick={seeAll}>
            {count > MOST_HERE ? `See all ${count} papers` : 'See what was found'}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

function Going({ run, literature, children }: { run: Research; literature: Literature; children?: ReactNode }) {
  const { problems, retry } = literature.research;
  const problem = problems[run.id];
  const { stage = 'plan', looked = 0 } = run.progress ?? {};
  if (problem) {
    return (
      <div className="pb-problem" role="alert">
        {problem}
        <span>
          <button type="button" className="text-btn" onClick={() => retry(run.id)}>
            Try again
          </button>
          {/\bkey\b|\bSettings\b/i.test(problem) && (
            <button type="button" className="text-btn" onClick={literature.onOpenSettings}>
              Open settings
            </button>
          )}
          {children}
        </span>
      </div>
    );
  }
  return (
    <div className="rs-going">
      <Loader2 size={17} className="spin" />
      <span role="status">
        {STAGES[stage]}…
        <small>
          {looked ? `${plural(looked, 'paper')} looked at so far. ` : ''}You can go on reading meanwhile.
        </small>
      </span>
      {children}
    </div>
  );
}

function Brief({ run, paper, number, literature }: { run: Research; paper: FoundPaper; number: number; literature: Literature }) {
  const { url, label } = linkOf(paper);
  const owned = ownedAs(literature.papers, run, paper);
  const project = literature.projectFor(run);
  return (
    <li className="rs-brief">
      <p className="rs-facts">
        <span className="cite" aria-label={`Number ${number} in the summary`}>
          {number}
        </span>
        <span className="rs-role" data-role={paper.role}>
          {ROLES[paper.role]}
        </span>
        <span className="quiet">{[paper.year, paper.venue].filter(Boolean).join(' · ')}</span>
      </p>
      <h4>
        <a href={url} target="_blank" rel="noopener noreferrer">
          <Prose text={paper.title} />
        </a>
      </h4>
      <div className="rs-foot">
        {owned ? <OwnedFoot {...{ owned, project }} /> : <AddFoot {...{ run, paper, project }} found={literature.found} />}
        <a className="rs-link" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={15} />
          {label}
        </a>
      </div>
    </li>
  );
}
