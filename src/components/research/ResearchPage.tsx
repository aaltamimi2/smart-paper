import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, FileUp, FolderPlus, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { ExchangeSource, PaperDocument, Project } from '../../types/paper';
import type { FoundPaper, Research, ResearchStage } from '../../types/research';
import { plural, shortAuthors } from '../../lib/paperView';
import { linkOf, ownedAs, ROLES, STAGES } from '../../lib/research/found';
import { arrivalId, type Arrival, type FoundPapers } from '../../lib/research/useFoundPapers';
import type { DeepResearch } from '../../lib/research/useResearch';
import { go, goBack, type Route } from '../../lib/route';
import { AnswerText } from '../AnswerText';
import { Prose } from '../Prose';
import { ErrorNote } from '../site/PageHead';
import { ProjectNameForm, useAllProjects } from '../site/projects';
import { LoadFailed } from '../site/ProjectsPage';
import { BackTitle } from '../site/ShelfPage';
import './research.css';

interface ResearchPageProps {
  researchId: string;
  research: DeepResearch;
  found: FoundPapers;
  papers: PaperDocument[];
  ready: boolean;
  /** The project that new papers go into, null for the library alone */
  into: string | null;
  onChangeInto: (projectId: string | null) => void;
  errorMessage: string | null;
  onDismissError: () => void;
}

const originOf = ({ paperId, projectId }: Pick<Research, 'paperId' | 'projectId'>): Route =>
  projectId ? { screen: 'project', projectId } : paperId ? { screen: 'read', paperId } : { screen: 'library' };

/** What a search of the literature came to, and each paper with the way to have it in the library. */
export function ResearchPage({ researchId, research, found, papers, ready, into, onChangeInto, errorMessage, onDismissError }: ResearchPageProps) {
  const { runs, problems, load, dismiss, finished } = research;
  const run = runs.find((r) => r.id === researchId);
  const [failure, setFailure] = useState<'gone' | 'failed' | null>(null);
  const [problem, setProblem] = useState('');
  const isMissing = !run || (run.isDone && !run.result);
  useEffect(() => {
    if (!isMissing || failure || !research.enabled) return;
    load(researchId).catch((err: { status?: number }) => setFailure(err.status === 404 ? 'gone' : 'failed'));
  }, [failure, isMissing, load, research.enabled, researchId]);
  useEffect(() => {
    if (finished?.id === researchId) dismiss();
  }, [dismiss, finished, researchId]);

  const back = () => goBack(run ? originOf(run) : { screen: 'library' });
  const remove = () => {
    if (!window.confirm('Delete this search? Papers that you added stay in your library.')) return;
    research.remove(researchId).then(back, () => setProblem('This search could not be deleted. Check your connection and try again.'));
  };

  return (
    <main className="page rs-page">
      <BackTitle title="Deep research" fallback={back}>
        {run && (
          <button type="button" className="round-btn" onClick={remove} aria-label="Delete search">
            <Trash2 size={18} />
          </button>
        )}
      </BackTitle>
      {(errorMessage || problem) && <ErrorNote message={errorMessage || problem} onDismiss={() => (onDismissError(), setProblem(''))} />}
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
    <>
      <section className="rs-answer" aria-label="Summary">
        <AnswerText answer={result.answer} sources={sources} onOpenSource={showPaper} hideSources />
        <p className="quiet">
          {result.looked ? `Written by AI from ${plural(result.papers.length, 'paper')} out of ${result.looked} looked at in Europe PMC, arXiv and Crossref. ` : ''}
          {result.missed.length > 0 && `${result.missed.join(' and ')} did not answer in time, so some papers may be missing. `}
          {count > 0 && `You have ${count} of them already.`}
        </p>
      </section>
      {result.papers.length > 0 && (
        <>
          <Destination project={project} onChange={onChangeInto} />
          {loose.map((a) => (
            <p key={a.id} className={`rs-loose${a.failed ? ' has-failed' : ''}`} role="status">
              {!a.failed && a.label.endsWith('.') === false && <Loader2 size={16} className="spin" />}
              <span>
                <strong>{a.file}</strong> {a.label}
              </span>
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
        </>
      )}
    </>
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
  const arrival = found.arrivals.find((a) => a.id === arrivalId(run, paper));
  const { url, place } = linkOf(paper);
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
      {paper.authors && <p className="quiet one-line">{shortAuthors(paper.authors, 3)}</p>}
      <p>
        <Prose text={paper.why} />
      </p>
      {paper.quote && (
        <blockquote>
          “<Prose text={paper.quote} />”<cite>{paper.isRead ? 'From the paper' : 'From the abstract'}</cite>
        </blockquote>
      )}
      <div className="rs-foot">
        {owned ? <OwnedFoot {...{ owned, project }} /> : <AddFoot {...{ run, paper, project, found, arrival }} />}
        <a className="rs-link" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} />
          Open at {place}
        </a>
      </div>
    </li>
  );
}

function OwnedFoot({ owned, project }: { owned: PaperDocument; project: Project | null }) {
  const { setPaper } = useAllProjects();
  return (
    <>
      <button type="button" className="btn rs-owned" onClick={() => go({ screen: 'paper', paperId: owned.id })}>
        <Check size={18} />
        In your library
      </button>
      {project && !project.paperIds.includes(owned.id) && (
        <button type="button" className="btn" onClick={() => setPaper(project, owned.id, true)}>
          <FolderPlus size={18} />
          Add to “{project.name}”
        </button>
      )}
    </>
  );
}

function AddFoot({ run, paper, project, found, arrival }: Pick<FoundCardProps, 'run' | 'paper' | 'project' | 'found'> & { arrival?: Arrival }) {
  const input = useRef<HTMLInputElement | null>(null);
  const projectId = project?.id ?? null;
  if (arrival?.other) {
    const { title, keep, drop } = arrival.other;
    return (
      <div className="rs-other" role="alert">
        <p>
          This PDF seems to be another paper: <strong>{title}</strong>
        </p>
        <button type="button" className="btn btn-sm" onClick={keep}>
          Add it anyway
        </button>
        <button type="button" className="btn btn-sm" onClick={drop}>
          Leave it out
        </button>
      </div>
    );
  }
  if (arrival && !arrival.failed) {
    return (
      <span className="rs-arriving" role="status">
        <Loader2 size={18} className="spin" />
        {arrival.label}
      </span>
    );
  }
  return (
    <>
      {paper.open ? (
        <button type="button" className="btn btn-primary" onClick={() => found.addOpen(run, paper, projectId)}>
          <Plus size={18} />
          {project ? `Add to “${project.name}”` : 'Add to library'}
        </button>
      ) : null}
      {(!paper.open || arrival?.failed) && (
        <button type="button" className="btn" onClick={() => input.current?.click()}>
          <FileUp size={18} />
          Add the PDF
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        aria-label={`PDF of ${paper.title}`}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) found.addFiles(run, files.slice(0, 1), paper, projectId);
        }}
      />
      {arrival?.failed && (
        <p className="rs-problem" role="alert">
          {arrival.label}
        </p>
      )}
    </>
  );
}
