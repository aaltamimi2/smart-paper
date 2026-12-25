import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderOpen, Pencil, Plus, TextSearch, Trash2, X } from 'lucide-react';
import type { Exchange, ExchangeSource, PaperDocument, Project } from '../../types/paper';
import { hasPages, plural, searchPapers, shortAuthors } from '../../lib/paperView';
import { inPaperOrder } from '../../lib/reader/notes';
import { notesWith } from '../../lib/readers/threads';
import { go, goBack, useLeftView } from '../../lib/route';
import { ALL_SORTS, SORT_LABELS, sortLine, sortPapers } from '../../lib/shelves';
import { useProjectNotebook, type ProjectNotebook } from '../../lib/useProjects';
import type { DeepResearch } from '../../lib/research/useResearch';
import { useSort } from '../../lib/useSort';
import { AnswerText } from '../AnswerText';
import { ResearchForm, ResearchList } from '../research/ResearchForm';
import { labelOf, NoteRow } from '../NotesPanel';
import { Cover } from './Cover';
import { GitFolderLine } from './GitFolderLine';
import { ErrorNote } from './PageHead';
import { ProjectAsk, type AskSetup } from './ProjectAsk';
import { ProjectNameForm, useAllProjects } from './projects';
import { LoadFailed } from './ProjectsPage';
import { Sheet } from './Sheet';
import { BackTitle } from './ShelfPage';
import { SortRow } from './SortRow';

interface ProjectPageProps {
  projectId: string;
  /** The whole library */
  papers: PaperDocument[];
  ready: boolean;
  ask: AskSetup;
  research: DeepResearch;
  errorMessage: string | null;
  onDismissError: () => void;
  /** Opens the sheet for a paper that isn't in the library yet */
  onAddNew: () => void;
}

const back = () => goBack({ screen: 'projects' });

export function ProjectPage({ projectId, papers, ready, ask, research, errorMessage, onDismissError, onAddNew }: ProjectPageProps) {
  const { status, projects, retry } = useAllProjects();
  const project = projects.find((p) => p.id === projectId);
  if (project && ready) return <OpenProject {...{ project, papers, ask, research, errorMessage, onDismissError, onAddNew }} />;
  return (
    <main className="page">
      <BackTitle title={project?.name ?? 'Project'} fallback={back} />
      {status === 'error' ? (
        <LoadFailed what="This project" onRetry={retry} />
      ) : status === 'ready' && ready ? (
        <p className="empty-line quiet">This project doesn’t exist any more.</p>
      ) : (
        <div className="card featured skeleton" aria-label="Loading the project" />
      )}
    </main>
  );
}

type Tab = 'papers' | 'notes' | 'ask';

/** What a reader comes back to from a paper: the part of the project, and how far down the page and the answers */
interface LeftView {
  tab: Tab;
  page: number;
  answers: number;
}

function OpenProject({
  project,
  papers,
  ask,
  research,
  errorMessage,
  onDismissError,
  onAddNew,
}: Omit<ProjectPageProps, 'projectId' | 'ready'> & { project: Project }) {
  const { rename, remove } = useAllProjects();
  const notebook = useProjectNotebook(project.id, project.updatedAt);
  const answers = useRef<HTMLDivElement | null>(null);
  const left: LeftView | null = useLeftView<LeftView>((): LeftView => ({ tab, page: window.scrollY, answers: answers.current?.scrollTop ?? 0 }));
  const [tab, setTab] = useState<Tab>(left?.tab ?? 'papers');
  const isLoaded = notebook.status === 'ready';
  useLayoutEffect(() => {
    if (!left || !isLoaded) return;
    answers.current?.scrollTo(0, left.answers);
    window.scrollTo(0, left.page);
  }, [isLoaded, left]);
  const [sheet, setSheet] = useState<'papers' | 'name' | 'research' | null>(null);
  const [problem, setProblem] = useState('');
  const byId = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers]);
  const inside = project.paperIds.flatMap((id) => byId.get(id) ?? []);

  const handleRemove = () => {
    if (!window.confirm(`Delete the project “${project.name}” and the questions you asked across it? Its papers and notes stay in your library.`)) return;
    remove(project).then(back, () => setProblem('This project could not be deleted. Check your connection and try again.'));
  };

  return (
    <main className="page project-page" data-tab={tab}>
      <BackTitle title={project.name} fallback={back}>
        <button type="button" className="round-btn" onClick={() => setSheet('name')} aria-label="Rename project">
          <Pencil size={18} />
        </button>
        <button type="button" className="round-btn" onClick={handleRemove} aria-label="Delete project">
          <Trash2 size={18} />
        </button>
      </BackTitle>
      {(errorMessage || problem) && (
        <ErrorNote message={errorMessage || problem} onDismiss={() => (onDismissError(), setProblem(''))} />
      )}

      <GitFolderLine projectId={project.id} hasWordFile={inside.some((p) => !hasPages(p))} />

      <div className="pill-switch project-tabs" role="group" aria-label="Part of the project">
        {(['papers', 'notes', 'ask'] as const).map((id) => (
          <button key={id} type="button" className={`tab-${id}`} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {{ papers: 'Papers', notes: 'Notes', ask: 'Ask' }[id]}
          </button>
        ))}
      </div>

      <div className="project-columns">
        <div className="project-main">
          {tab === 'notes' ? (
            <ProjectNotes notebook={notebook} papers={inside} onRetry={notebook.retry} />
          ) : (
            <ProjectPapers project={project} papers={inside} notebook={notebook} onAdd={() => setSheet('papers')} onFind={() => setSheet('research')} />
          )}
        </div>
        <ProjectAsk project={project} papers={inside} notebook={notebook} setup={ask} onOpenSource={openSource} list={answers} isBack={left !== null} isShown={tab === 'ask'} />
      </div>

      {sheet === 'papers' && <AddPapersSheet project={project} papers={papers} onAddNew={() => (setSheet(null), onAddNew())} onClose={() => setSheet(null)} />}
      {sheet === 'research' && (
        <Sheet title="Deep research" onClose={() => setSheet(null)}>
          <ResearchForm
            research={research}
            from={{ projectId: project.id }}
            canAsk={ask.isReady}
            onOpenSettings={ask.onOpenSettings}
            onStarted={(run) => go({ screen: 'research', researchId: run.id })}
          />
          <ResearchList research={research} from={{ projectId: project.id }} />
          <p className="quiet">It searches Europe PMC, arXiv and Crossref, and takes one to two minutes and less than 1 cent of your AI credit.</p>
        </Sheet>
      )}
      {sheet === 'name' && (
        <Sheet title="Rename project" onClose={() => setSheet(null)}>
          <ProjectNameForm label="Project name" name={project.name} onSave={async (name) => (await rename(project, name), setSheet(null))} />
        </Sheet>
      )}
    </main>
  );
}

function openSource({ paperId, at, url }: ExchangeSource) {
  if (paperId) go({ screen: 'read', paperId, at });
  else if (url && /^https?:/i.test(url)) window.open(url, '_blank', 'noopener');
}

interface PapersProps {
  project: Project;
  papers: PaperDocument[];
  notebook: ProjectNotebook;
  onAdd: () => void;
  /** Looks for papers in the literature */
  onFind: () => void;
}

function ProjectPapers({ project, papers, notebook, onAdd, onFind }: PapersProps) {
  const { setPaper } = useAllProjects();
  const choice = useSort('project', ALL_SORTS);
  if (papers.length === 0) {
    return (
      <div className="empty">
        <span className="empty-mark">
          <FolderOpen size={34} />
        </span>
        <h2>No papers in this project yet</h2>
        <p className="quiet">Notes and questions you already have on a paper come with it.</p>
        <button type="button" className="btn btn-primary btn-lg" onClick={onAdd}>
          Add papers
        </button>
        <button type="button" className="btn" onClick={onFind}>
          <TextSearch size={18} />
          Find papers
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="project-add">
        <button type="button" className="btn" onClick={onAdd}>
          <Plus size={18} />
          Add papers
        </button>
        <button type="button" className="btn" onClick={onFind}>
          <TextSearch size={18} />
          Find papers
        </button>
      </div>
      {papers.length > 1 && <SortRow choice={choice} labels={SORT_LABELS} />}
      <ul className="shelf-list">
        {sortPapers(papers, choice.sort, choice.reversed, project.addedAt).map((paper) => {
          const notes = notebook.notes.filter((n) => n.paperId === paper.id && !n.lab).length;
          const talked = notebook.paperExchanges.filter((e) => e.paperId === paper.id);
          const asked = talked.filter((e) => !e.callId).length;
          const calls = new Set(talked.flatMap((e) => e.callId ?? [])).size;
          const kept = [notes && plural(notes, 'note'), asked && plural(asked, 'question'), calls && plural(calls, 'call')]
            .filter(Boolean)
            .join(' · ');
          const sortedBy = sortLine(paper, choice.sort, project.addedAt);
          return (
            <li key={paper.id} className="shelf-row project-row">
              <Cover paper={paper} />
              <div className="shelf-row-text">
                <h3>
                  <button type="button" className="cover-link" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
                    {paper.title}
                  </button>
                </h3>
                <p className="quiet one-line">{shortAuthors(paper.authors)}</p>
                {sortedBy && <p className="quiet">{sortedBy}</p>}
                {kept && <p className="quiet">{kept}</p>}
              </div>
              <button
                type="button"
                className="round-btn"
                aria-label={`Take ${paper.title} out of this project`}
                onClick={() => setPaper(project, paper.id, false)}
              >
                <X size={18} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Every highlight and note, and what was asked while reading, paper by paper. */
function ProjectNotes({ notebook, papers, onRetry }: { notebook: ProjectNotebook; papers: PaperDocument[]; onRetry: () => void }) {
  if (notebook.status === 'error') return <LoadFailed what="Your notes" onRetry={onRetry} />;
  if (notebook.status === 'loading') return <div className="card featured skeleton" aria-label="Loading your notes" />;
  const groups = papers
    .map((paper) => ({
      paper,
      // Of the AI labs, only what the reader has answered
      notes: inPaperOrder(notesWith(notebook.notes.filter((n) => n.paperId === paper.id), [])),
      asked: notebook.paperExchanges.filter((e) => e.paperId === paper.id),
    }))
    .filter((g) => g.notes.length + g.asked.length > 0);
  if (groups.length === 0) {
    return (
      <p className="empty-line quiet">
        Highlights, notes and questions you make while reading these papers show up here. Select any text in a paper to begin.
      </p>
    );
  }
  return groups.map(({ paper, notes, asked }) => {
    const show = (at: string) => go({ screen: 'read', paperId: paper.id, at });
    return (
      <section key={paper.id} className="project-notes">
        <h2>{paper.title}</h2>
        {notes.map((note) => (
          <NoteRow key={note.id} note={note} label={labelOf(paper, note)} onShow={show} />
        ))}
        {asked.map((e) => (
          <AskedRow key={e.id} exchange={e} onShow={show} />
        ))}
      </section>
    );
  });
}

function AskedRow({ exchange: e, onShow }: { exchange: Exchange; onShow: (at: string) => void }) {
  const origin = e.findingId ? 'Checked in the background' : e.callId ? 'You said in a call' : 'You asked';
  return (
    <details className="card asked-row">
      <summary>
        <span className="quiet one-line">{e.placeLabel ? `${origin} at ${e.placeLabel.replace(/\.$/, '')}` : origin}</span>
        {e.question}
      </summary>
      <AnswerText answer={e.answer} sources={e.sources} onOpenSource={openSource} />
      {e.segmentIndex !== undefined && (
        <button type="button" className="text-btn" onClick={() => onShow(String(e.segmentIndex))}>
          Show in the paper
        </button>
      )}
    </details>
  );
}

function AddPapersSheet({ project, papers, onAddNew, onClose }: { project: Project; papers: PaperDocument[]; onAddNew: () => void; onClose: () => void }) {
  const { setPaper } = useAllProjects();
  const [query, setQuery] = useState('');
  const own = papers.filter((p) => !p.isSample);
  const found = searchPapers(own, query) ?? own;
  return (
    <Sheet title="Add papers" onClose={onClose}>
      <button type="button" className="btn" onClick={onAddNew}>
        <Plus size={18} />
        Add a new paper by link or file
      </button>
      {own.length > 6 && (
        <div className="link-field">
          <input
            type="text"
            placeholder="Search your library"
            aria-label="Search your library"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}
      <ul className="pick-list">
        {found.map((paper) => {
          const inside = project.paperIds.includes(paper.id);
          return (
            <li key={paper.id}>
              <button type="button" role="checkbox" aria-checked={inside} onClick={() => setPaper(project, paper.id, !inside)}>
                <span className="pick-text">
                  <strong>{paper.title}</strong>
                  <span className="quiet one-line">{shortAuthors(paper.authors)}</span>
                </span>
                <span className="pick-box" aria-hidden="true">
                  {inside && <Check size={16} />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {found.length === 0 && (
        <p className="quiet">{own.length ? 'No papers match.' : 'Your library is empty.'}</p>
      )}
      <button type="button" className="btn btn-primary btn-lg" onClick={onClose}>
        Done
      </button>
    </Sheet>
  );
}
