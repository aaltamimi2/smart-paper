import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Exchange, PaperNote, Project } from '../types/paper';
import type { PaperCall } from '../types/call';
import { exchangesOf } from './call/callStore';
import { apiJson } from './paperStore';
import type { NotebookStatus } from './useNotebook';

export const MAX_PROJECT_NAME = 80;

export interface Projects {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  status: NotebookStatus;
  /** The one changed last comes first */
  projects: Project[];
  retry: () => void;
  /** Resolves to the new project, once it is saved */
  create: (name: string, paperIds?: string[]) => Promise<Project>;
  rename: (project: Project, name: string) => Promise<void>;
  remove: (project: Project) => Promise<void>;
  /** Puts a paper in a project or takes it out. Shows at once, and goes back when it can't be saved. */
  setPaper: (project: Project, paperId: string, inside: boolean) => void;
}

const pathOf = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;

export function useProjects(ownerId: string | null, onSaveFailed: () => void): Projects {
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<NotebookStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const failed = useRef(onSaveFailed);
  failed.current = onSaveFailed;

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    setStatus('loading');
    apiJson<{ projects: Project[] }>('/api/projects').then(
      (saved) => {
        if (!active) return;
        setProjects(saved.projects);
        setStatus('ready');
      },
      (err) => {
        console.warn('Projects could not be loaded', err);
        if (active) setStatus('error');
      }
    );
    return () => {
      active = false;
      setProjects([]);
    };
  }, [attempt, ownerId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** `order` is that of the papers before one was taken out, to put it back at its place with the time it had */
  const putPaper = useCallback((projectId: string, paperId: string, inside: boolean, order?: string[]) => {
    setProjects((list) =>
      list.map((p) => {
        if (p.id !== projectId || p.paperIds.includes(paperId) === inside) return p;
        const paperIds = inside ? [paperId, ...p.paperIds] : p.paperIds.filter((id) => id !== paperId);
        if (inside && order) return { ...p, paperIds: paperIds.sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
        return { ...p, paperIds, addedAt: inside ? { ...p.addedAt, [paperId]: Date.now() } : p.addedAt };
      })
    );
  }, []);

  const setPaper = useCallback(
    (project: Project, paperId: string, inside: boolean) => {
      putPaper(project.id, paperId, inside);
      apiJson(`${pathOf(project.id)}/papers/${encodeURIComponent(paperId)}`, { method: inside ? 'PUT' : 'DELETE' }).then(
        // The new time tells the project's page to load the notes of its papers again
        () => setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, updatedAt: Date.now() } : p))),
        () => {
          putPaper(project.id, paperId, !inside, project.paperIds);
          failed.current();
        }
      );
    },
    [putPaper]
  );

  const create = useCallback(
    async (name: string, paperIds: string[] = []) => {
      const { project } = await apiJson<{ project: Project }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ id: crypto.randomUUID(), name }),
      });
      setProjects((list) => [project, ...list]);
      for (const paperId of paperIds) setPaper(project, paperId, true);
      return project;
    },
    [setPaper]
  );

  const rename = useCallback(async (project: Project, name: string) => {
    const saved = await apiJson<{ name: string }>(pathOf(project.id), { method: 'PATCH', body: JSON.stringify({ name }) });
    setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, name: saved.name } : p)));
  }, []);

  const remove = useCallback(async (project: Project) => {
    await apiJson(pathOf(project.id), { method: 'DELETE' });
    setProjects((list) => list.filter((p) => p.id !== project.id));
  }, []);

  return useMemo(
    () => ({ enabled: Boolean(ownerId), status, projects, retry, create, rename, remove, setPaper }),
    [create, ownerId, projects, remove, rename, retry, setPaper, status]
  );
}

interface Loaded {
  status: NotebookStatus;
  /** Of all its papers */
  notes: PaperNote[];
  /** Asked while reading one of its papers, and said or checked in calls about them */
  paperExchanges: Exchange[];
  /** Asked across the project */
  exchanges: Exchange[];
}

const EMPTY: Loaded = { status: 'loading', notes: [], paperExchanges: [], exchanges: [] };

export type ProjectNotebook = ReturnType<typeof useProjectNotebook>;

/** What the papers of a project gathered, loaded again when the project was `changedAt` a later time. */
export function useProjectNotebook(projectId: string, changedAt: number) {
  const [notebook, setNotebook] = useState<Loaded>(EMPTY);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    apiJson<Omit<Loaded, 'status'> & { calls?: PaperCall[] }>(`${pathOf(projectId)}/notebook`).then(
      ({ notes, paperExchanges, calls = [], exchanges }) => {
        const asked = [...paperExchanges, ...calls.flatMap(exchangesOf)].sort((a, b) => a.createdAt - b.createdAt);
        if (active) setNotebook({ status: 'ready', notes, paperExchanges: asked, exchanges });
      },
      (err) => {
        console.warn('The project could not be loaded', err);
        if (active) setNotebook((now) => (now.status === 'ready' ? now : { ...EMPTY, status: 'error' }));
      }
    );
    return () => {
      active = false;
    };
  }, [attempt, changedAt, projectId]);

  const retry = useCallback(() => {
    setNotebook(EMPTY);
    setAttempt((n) => n + 1);
  }, []);
  const changeExchanges = useCallback(
    (fn: (list: Exchange[]) => Exchange[]) => setNotebook((now) => ({ ...now, exchanges: fn(now.exchanges) })),
    []
  );
  const addNote = useCallback((note: PaperNote) => setNotebook((now) => ({ ...now, notes: [...now.notes, note] })), []);
  return { ...notebook, retry, changeExchanges, addNote };
}

/** `headers` carry the reader's own key, if they entered one. `foundIn` is a search of the literature that it is about. */
export async function askProject(projectId: string, question: string, provider: string, headers: Record<string, string>, foundIn?: string): Promise<{ exchange: Exchange; note?: PaperNote }> {
  return apiJson(`${pathOf(projectId)}/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ question, provider, foundIn }),
  });
}
