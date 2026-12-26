import { useContext, useEffect, useMemo, useState } from 'react';
import { Check, ExternalLink, Loader2, Trash2, X } from 'lucide-react';
import type { ExchangeSource, PaperDocument, Project } from '../../types/paper';
import type { FoundPaper, Research, ResearchStage } from '../../types/research';
import { plural } from '../../lib/paperView';
import { Authors } from '../site/Authors';
import { linkOf, ownedAs, ROLES, STAGES } from '../../lib/research/found';
import { sureToRemove } from '../../lib/research/literature';
import type { FoundPapers } from '../../lib/research/useFoundPapers';
import type { DeepResearch } from '../../lib/research/useResearch';
import { go, goBack, type Route } from '../../lib/route';
import { AnswerText } from '../AnswerText';
import { Prose } from '../Prose';
import { BackTitle, ErrorContext, ErrorNote } from '../site/PageHead';
import { LoadFailed, ProjectNameForm, useAllProjects } from '../site/projects';
import { AddFoot, OwnedFoot } from './FoundActions';
import './research.css';

interface ResearchPageProps {
  researchId: string;
  research: DeepResearch;
  /** Deletes a search, and its question in the chat */
  onRemove: (id: string) => Promise<void>;
  found: FoundPapers;
  papers: PaperDocument[];
  ready: boolean;
  /** The project that new papers go into, null for the library alone */
  into: string | null;
  onChangeInto: (projectId: string | null) => void;
}

const originOf = ({ paperId, projectId }: Pick<Research, 'paperId' | 'projectId'>): Route =>
  projectId ? { screen: 'project', projectId } : paperId ? { screen: 'read', paperId } : { screen: 'library' };

/** What a search of the literature came to, and each paper with the way to have it in the library. */
export function ResearchPage({ researchId, research, onRemove, found, papers, ready, into, onChangeInto }: ResearchPageProps) {
  const { runs, problems, load, dismiss, finished } = research;
  const run = runs.find((r) => r.id === researchId);
  const [failure, setFailure] = useState<'gone' | 'failed' | null>(null);
  const { tell } = useContext(ErrorContext);
  const isMissing = !run || (run.isDone && !run.result);
  useEffect(() => {
    if (!isMissing || failure || !research.enabled) return;
    load(researchId).catch((err: { status?: number }) => setFailure(err.status === 404 ? 'gone' : 'failed'));
  }, [failure, isMissing, load, research.enabled, researchId]);
  useEffect(() => {
    if (finished?.id === researchId) dismiss();
  }, [dismiss, finished, researchId]);

  const origin: Route = run ? originOf(run) : { screen: 'library' };
  const remove = () => {
    if (!run || !window.confirm(sureToRemove(run))) return;
    onRemove(researchId).then(() => goBack(origin), () => tell('This search could not be deleted. Check your connection and try again.'));
  };

  return (
    <main className="page rs-page">
      <BackTitle title="Deep research" fallback={origin}>
        {run && (
          <button type="button" className="round-btn" onClick={remove} aria-label={run.isDone ? 'Delete search' : 'Stop this search'}>
            <Trash2 size={18} />
          </button>
        )}
      </BackTitle>
      <ErrorNote />
      {isMissing || !run || !ready ? (
        failure === 'gone' ? (
          <p className="empty-line quiet">This search doesn’t exist any more.</p>
        ) : failure ? (
          <LoadFailed what="This search" onRetry={() => setFailure(null)} />
        ) : (
          <div className="card featured skeleton" aria-label="Loading the search" />
        )
      ) : (
        <>
          <Question run={run} papers={papers} />
          {run.result ? (
            <Results run={run} result={run.result} {...{ found, papers, into, onChangeInto }} />
          ) : (
            <Progress run={run} problem={problems[run.id]} onRetry={() => research.retry(run.id)} />
          )}
        </>
      )}
    </main>
  );
}

function Question({ run, papers }: { run: Research; papers: PaperDocument[] }) {
  const paper = papers.find((p) => p.id === run.paperId);
  return (
    <header className="rs-question">
      <h2>{run.question}</h2>
      {paper && (
        <p className="quiet">
          Asked while reading{' '}
          <button type="button" className="text-btn" onClick={() => go({ screen: 'read', paperId: paper.id })}>
            {paper.title}
          </button>
        </p>
      )}
    </header>
  );
}

function Progress({ run, problem, onRetry }: { run: Research; problem?: string; onRetry: () => void }) {
  const { stage = 'plan', looked = 0, kept = 0 } = run.progress ?? {};
  const stages = Object.keys(STAGES) as ResearchStage[];
  const at = stages.indexOf(stage);
  return (
    <section className="rs-progress" aria-label="How far the search is">
      <ol>
        {stages.map((s, i) => (
          <li key={s} className={i < at ? 'is-done' : i === at ? 'is-now' : undefined} aria-current={i === at ? 'step' : undefined}>
            <span aria-hidden="true">{i < at ? <Check size={16} /> : i === at && !problem ? <Loader2 size={16} className="spin" /> : null}</span>
            {STAGES[s]}
          </li>
        ))}
      </ol>
      {problem ? (
        <p className="rs-problem" role="alert">
          {problem}{' '}
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : (
        <p className="quiet" role="status">
          {looked ? `${plural(looked, 'paper')} looked at so far${kept ? `, ${kept} of them promising` : ''}. ` : ''}You can go on reading. The search continues while Smart Paper is open.
        </p>
      )}
    </section>
  );
}

interface ResultsProps {
  run: Research;
  result: NonNullable<Research['result']>;
  found: FoundPapers;
  papers: PaperDocument[];
  into: string | null;
  onChangeInto: (projectId: string | null) => void;
}

function Results({ run, result, found, papers, into, onChangeInto }: ResultsProps) {
  const { projects } = useAllProjects();
  const project = projects.find((p) => p.id === into) ?? null;
  const [shown, setShown] = useState('');
  const sources = useMemo(() => result.papers.map((p): ExchangeSource => ({ key: p.key, kind: 'outside', title: p.title, label: '', url: linkOf(p).url })), [result.papers]);
  const showPaper = ({ key }: ExchangeSource) => {
    setShown(key);
    document.getElementById(`found-${key}`)?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const loose = found.arrivals.filter((a) => a.file && a.id.startsWith(`${run.id} `));
  const owned = result.papers.map((p) => ownedAs(papers, run, p));
  const count = owned.filter(Boolean).length;
  return (
    <div className="rs-results">
      <section className="rs-answer" aria-label="Summary">
        <AnswerText answer={result.answer} sources={sources} onOpenSource={showPaper} hideSources />
        <p className="quiet">
          {result.looked ? `Written by AI from ${plural(result.papers.length, 'paper')} out of ${result.looked} looked at in Europe PMC, arXiv and Crossref. ` : ''}
          {result.missed.length > 0 && `${result.missed.join(' and ')} did not answer in time, so some papers may be missing. `}
          {count > 0 && `You have ${count} of them already.`}
        </p>
      </section>
      {result.papers.length > 0 && (
        <div className="rs-found">
          <Destination project={project} onChange={onChangeInto} />
          {loose.map((a) => (
            <p key={a.id} className={`rs-loose${a.failed ? ' has-failed' : ''}`} role="status">
              {!a.failed && a.label.endsWith('.') === false && <Loader2 size={16} className="spin" />}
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
          ))}
          <ul className="rs-papers" aria-label="Papers found">
            {result.papers.map((paper, i) => (
              <FoundCard key={paper.key} {...{ run, paper, project, found }} number={i + 1} owned={owned[i]} isShown={shown === paper.key} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const LIBRARY = '';
const NEW = 'new';

/** Where the papers go that the reader adds */
function Destination({ project, onChange }: { project: Project | null; onChange: (projectId: string | null) => void }) {
  const { enabled, projects, create } = useAllProjects();
  const [isNaming, setNaming] = useState(false);
  if (!enabled) return null;
  return (
    <div className="rs-into">
      <label>
        Add papers to
        <select
          value={isNaming ? NEW : (project?.id ?? LIBRARY)}
          onChange={(e) => {
            setNaming(e.target.value === NEW);
            if (e.target.value !== NEW) onChange(e.target.value || null);
          }}
        >
          <option value={LIBRARY}>My library</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              Library and “{p.name}”
            </option>
          ))}
          <option value={NEW}>A new project…</option>
        </select>
      </label>
      {isNaming && (
        <ProjectNameForm
          label="Name of the new project"
          onSave={async (name) => {
            const made = await create(name);
            onChange(made.id);
            setNaming(false);
          }}
        />
      )}
      <p className="quiet only-wide">You can drop PDFs anywhere on this page. Each finds its place in the list.</p>
    </div>
  );
}

interface FoundCardProps {
  run: Research;
  paper: FoundPaper;
  number: number;
  owned?: PaperDocument;
  project: Project | null;
  found: FoundPapers;
  /** The reader came to it from the summary */
  isShown: boolean;
}

function FoundCard({ run, paper, number, owned, project, found, isShown }: FoundCardProps) {
  const { url, label } = linkOf(paper);
  return (
    <li id={`found-${paper.key}`} className={`card rs-paper${isShown ? ' is-shown' : ''}`}>
      <p className="rs-facts">
        <span className="cite" aria-label={`Number ${number} in the summary`}>
          {number}
        </span>
        <span className="rs-role" data-role={paper.role}>
          {ROLES[paper.role]}
        </span>
        <span className="quiet">
          {[paper.year, paper.venue, paper.citations && plural(paper.citations, 'citation')].filter(Boolean).join(' · ')}
        </span>
      </p>
      <h3>
        <a href={url} target="_blank" rel="noopener noreferrer">
          <Prose text={paper.title} />
        </a>
      </h3>
      {paper.authors && <Authors authors={paper.authors} keep={3} />}
      <p>
        <Prose text={paper.why} />
      </p>
      {paper.quote && (
        <blockquote>
          “<Prose text={paper.quote} />”<cite>{paper.isRead ? 'From the paper' : 'From the abstract'}</cite>
        </blockquote>
      )}
      <div className="rs-foot">
        {owned ? <OwnedFoot {...{ owned, project }} /> : <AddFoot {...{ run, paper, project, found }} />}
        <a className="rs-link" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} />
          {label}
        </a>
      </div>
    </li>
  );
}
