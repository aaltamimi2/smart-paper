import { useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import type { PaperDocument, Project } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { go, goBack } from '../../lib/route';
import { lastOpened } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { CoverStack } from './Shelves';
import { ErrorNote } from './PageHead';
import { NewProjectSheet, useAllProjects } from './projects';
import { BackTitle } from './ShelfPage';
import { SortRow } from './SortRow';

type ProjectSort = 'changed' | 'opened' | 'created' | 'name';

const SORTS: readonly ProjectSort[] = ['changed', 'opened', 'created', 'name'];
const PROJECT_SORT_LABELS: Record<ProjectSort, string> = {
  changed: 'Last changed',
  opened: 'Last opened',
  created: 'Date created',
  name: 'Name',
};

/** Latest first, names A to Z. A project was opened when one of its papers was. */
function sortProjects(projects: Project[], papersOf: (project: Project) => PaperDocument[], sort: ProjectSort, reversed: boolean): Project[] {
  const time = (p: Project) => {
    if (sort === 'opened') return Math.max(0, ...papersOf(p).map((paper) => lastOpened(paper) ?? 0));
    return sort === 'created' ? p.createdAt : p.updatedAt;
  };
  const sorted = [...projects].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : time(b) - time(a)));
  return reversed ? sorted.reverse() : sorted;
}

interface ProjectsPageProps {
  papers: PaperDocument[];
  ready: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
}

export function ProjectsPage({ papers, ready, errorMessage, onDismissError }: ProjectsPageProps) {
  const { status, projects, retry } = useAllProjects();
  const [naming, setNaming] = useState(false);
  const byId = new Map(papers.map((p) => [p.id, p]));
  const papersOf = (project: Project) => project.paperIds.flatMap((id) => byId.get(id) ?? []);
  const loaded = ready && status === 'ready';
  const choice = useSort('projects', SORTS);

  return (
    <main className="page">
      <BackTitle title="Projects" fallback={() => goBack({ screen: 'library' })}>
        {loaded && projects.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => setNaming(true)}>
            <Plus size={18} />
            New project
          </button>
        )}
      </BackTitle>
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {!loaded && status !== 'error' && <div className="card featured skeleton" aria-label="Loading your projects" />}
      {status === 'error' && <LoadFailed what="Your projects" onRetry={retry} />}

      {loaded && projects.length > 1 && <SortRow choice={choice} labels={PROJECT_SORT_LABELS} />}
      {loaded && projects.length > 0 && (
        <div className="shelf-tiles">
          {sortProjects(projects, papersOf, choice.sort, choice.reversed).map((project) => {
            const inside = papersOf(project);
            return (
              <article key={project.id} className="card shelf-tile">
                <CoverStack papers={inside} />
                <span className="shelf-tile-text">
                  <button type="button" className="cover-link" onClick={() => go({ screen: 'project', projectId: project.id })}>
                    {project.name}
                  </button>
                  <span className="quiet">{plural(inside.length, 'paper')}</span>
                </span>
              </article>
            );
          })}
        </div>
      )}

      {loaded && projects.length === 0 && (
        <div className="empty">
          <span className="empty-mark">
            <FolderOpen size={34} />
          </span>
          <h2>No projects yet</h2>
          <p className="quiet">
            A project keeps papers together with your notes, highlights and questions on them, so you can ask about all of
            them at once.
          </p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setNaming(true)}>
            New project
          </button>
        </div>
      )}

      {naming && (
        <NewProjectSheet onClose={() => setNaming(false)} onCreated={({ id }) => go({ screen: 'project', projectId: id })} />
      )}
    </main>
  );
}

export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p className="empty-line quiet" role="alert">
      {what} could not be loaded.{' '}
      <button type="button" className="text-btn" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
