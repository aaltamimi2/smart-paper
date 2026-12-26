import { createContext, useContext, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Project } from '../../types/paper';
import { MAX_PROJECT_NAME, type Projects } from '../../lib/useProjects';
import { Sheet } from './Sheet';

const nothing = async () => {};

/** The reader's projects, for any screen that shows or changes them. */
export const ProjectsContext = createContext<Projects>({
  enabled: false,
  status: 'loading',
  projects: [],
  retry: () => {},
  create: () => Promise.reject(new Error('Sign in to make projects.')),
  rename: nothing,
  remove: nothing,
  setPaper: () => {},
});

export const useAllProjects = () => useContext(ProjectsContext);

interface NameFormProps {
  label: string;
  name?: string;
  longest?: number;
  onSave: (name: string) => Promise<unknown>;
}

/** One field for the name of a project or a roadmap. It keeps what was typed when saving fails. */
export function ProjectNameForm({ label, name = '', longest = MAX_PROJECT_NAME, onSave }: NameFormProps) {
  const [typed, setTyped] = useState(name);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const problemId = useId();
  const next = typed.trim();
  return (
    <>
      <form
        className="link-field"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!next || busy) return;
          setBusy(true);
          setFailed(false);
          try {
            await onSave(next);
            setTyped('');
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          type="text"
          placeholder={label}
          aria-label={label}
          aria-describedby={failed ? problemId : undefined}
          maxLength={longest}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        {name ? (
          <button type="submit" className="btn btn-primary btn-sm" disabled={!next || next === name || busy}>
            Save
          </button>
        ) : (
          <button type="submit" className="round-btn round-accent" disabled={!next || busy} aria-label="Create project">
            <Plus size={20} />
          </button>
        )}
      </form>
      {failed && (
        <p id={problemId} className="field-problem" role="alert">
          This could not be saved. Check your connection and try again.
        </p>
      )}
    </>
  );
}

export function NewProjectSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (project: Project) => void }) {
  const { create } = useAllProjects();
  return (
    <Sheet title="New project" onClose={onClose}>
      <ProjectNameForm label="Project name" onSave={async (name) => onCreated(await create(name))} />
      <p className="quiet">Add papers from your library next. Your notes, highlights and questions on them come along.</p>
    </Sheet>
  );
}

export function LoadFailed({ what, className = 'empty-line quiet', onRetry }: { what: string; className?: string; onRetry: () => void }) {
  return (
    <p className={className} role="alert">
      {what} could not be loaded.{' '}
      <button type="button" className="text-btn" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

/** Which projects a paper is in, to switch on and off, and a field for a new one. */
export function ProjectChoice({ paperId }: { paperId: string }) {
  const { enabled, status, projects, retry, create, setPaper } = useAllProjects();
  if (!enabled) return null;
  return (
    <div className="choice">
      <strong>Projects</strong>
      {status === 'error' && <LoadFailed what="Your projects" className="quiet" onRetry={retry} />}
      {projects.length > 0 && (
        <div className="tag-list">
          {projects.map((project) => {
            const inside = project.paperIds.includes(paperId);
            return (
              <button
                key={project.id}
                type="button"
                className="tag"
                aria-pressed={inside}
                onClick={() => setPaper(project, paperId, !inside)}
              >
                {project.name}
              </button>
            );
          })}
        </div>
      )}
      {status === 'ready' && <ProjectNameForm label="New project" onSave={(name) => create(name, [paperId])} />}
    </div>
  );
}
