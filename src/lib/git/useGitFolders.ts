import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PaperDocument, Project } from '../../types/paper';
import { apiJson } from '../paperStore';
import { GitError, syncFolder, type GitProblem, type GitTarget } from './github';
import { notesFolder } from './notesFolder';
import { projectNotes, type SavedNotebook } from './projectNotes';

/** Kept in this browser only, like the other keys. */
const TOKEN_KEY = 'smart_paper_github_token_v1';
/** How often to look for new notes while the app is open */
const CHECK_MS = 60_000;
/** Notes made close together go in one commit */
const QUIET_MS = 3 * 60_000;
const PAPERS_PER_REQUEST = 20;

/** Where the notes of a project go. */
export interface GitFolder extends GitTarget {
  projectId: string;
  /** The project's updatedAt that the folder has. 0 before the first sync */
  syncedChange: number;
  syncedAt: number;
}

export interface GitActivity {
  busy: boolean;
  error?: { problem: GitProblem; message: string };
}

export interface GitFolders {
  /** False for anyone who has no library of their own, and for agents looking at the reader's */
  enabled: boolean;
  /** Undefined until they are loaded */
  folders: GitFolder[] | undefined;
  token: string;
  activity: Record<string, GitActivity>;
  setToken: (token: string) => void;
  /** Saves where the notes go, and sends them */
  connect: (projectId: string, target: GitTarget) => Promise<void>;
  disconnect: (projectId: string) => Promise<void>;
  sync: (projectId: string) => Promise<void>;
}

const pathOf = (projectId: string) => `/api/git-folders/${encodeURIComponent(projectId)}`;

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

/** One sync at a time, also across this browser's tabs. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request('smart-paper-git', work) : work();
}

/** Writes the notes of connected projects to their folders, on request and by itself soon after they change. */
export function useGitFolders(ownerId: string | null, papers: PaperDocument[]): GitFolders {
  const [folders, setFolders] = useState<GitFolder[]>();
  const [token, keepToken] = useState(readToken);
  const [activity, setActivity] = useState<Record<string, GitActivity>>({});
  const now = useRef({ folders, token, activity, papers });
  now.current = { folders, token, activity, papers };

  const loadFolders = useCallback(async () => {
    const saved = await apiJson<{ folders: GitFolder[] }>('/api/git-folders');
    setFolders(saved.folders);
    return saved.folders;
  }, []);

  useEffect(() => {
    if (!ownerId) return;
    loadFolders().catch((err) => console.warn('The connected repositories could not be loaded', err));
    return () => setFolders(undefined);
  }, [loadFolders, ownerId]);

  const send = useCallback(async (folder: GitFolder) => {
    const { projectId } = folder;
    const show = (next: GitActivity) => setActivity((all) => ({ ...all, [projectId]: next }));
    show({ busy: true });
    try {
      let change = 0;
      const load = async () => {
        const saved = await apiJson<SavedNotebook>(`/api/projects/${encodeURIComponent(projectId)}/notebook`);
        change = saved.updatedAt;
        const known = now.current.papers.filter((p) => saved.paperIds.includes(p.id));
        // Papers added on another device since this one loaded the library
        const missing = saved.paperIds.filter((id) => !known.some((p) => p.id === id));
        for (let i = 0; i < missing.length; i += PAPERS_PER_REQUEST) {
          const ids = missing.slice(i, i + PAPERS_PER_REQUEST).map(encodeURIComponent).join(',');
          known.push(...(await apiJson<{ papers: PaperDocument[] }>(`/api/papers?ids=${ids}`)).papers);
        }
        return notesFolder(projectNotes(saved, known));
      };
      // Marked so that a push of notes doesn't build or deploy the coding project
      const message = 'Update reading notes from Smart Paper [skip ci]';
      await alone(() => syncFolder(now.current.token, folder, projectId, load, message));
      const { syncedAt } = await apiJson<{ syncedAt: number }>(pathOf(projectId), {
        method: 'PATCH',
        body: JSON.stringify({ syncedChange: change }),
      });
      setFolders((list) => list?.map((f) => (f.projectId === projectId ? { ...f, syncedChange: change, syncedAt } : f)));
      show({ busy: false });
    } catch (err) {
      const problem = err instanceof GitError ? err.problem : 'other';
      show({ busy: false, error: { problem, message: err instanceof Error ? err.message : 'The notes could not be sent.' } });
    }
  }, []);

  const sync = useCallback(
    async (projectId: string) => {
      const folder = now.current.folders?.find((f) => f.projectId === projectId);
      if (folder && now.current.token && !now.current.activity[projectId]?.busy) await send(folder);
    },
    [send]
  );

  const isOn = Boolean(ownerId && token && folders?.length);
  useEffect(() => {
    if (!isOn) return;
    let checking = false;
    /** `atOnce` doesn't wait for a pause in the notes, for when the app may be about to close */
    const check = async (atOnce: boolean) => {
      if (checking) return;
      checking = true;
      try {
        const [list, { projects }] = await Promise.all([
          loadFolders(),
          apiJson<{ projects: Project[] }>('/api/projects'),
        ]);
        for (const folder of list) {
          const project = projects.find((p) => p.id === folder.projectId);
          if (!project || project.updatedAt <= folder.syncedChange) continue;
          const { busy, error } = now.current.activity[folder.projectId] ?? {};
          // Only the reader can solve the other problems
          if (busy || (error && error.problem !== 'network' && error.problem !== 'other')) continue;
          if (atOnce || Date.now() - project.updatedAt >= QUIET_MS) await send(folder);
        }
      } catch (err) {
        console.warn('Notes could not be checked for the repository', err);
      } finally {
        checking = false;
      }
    };
    void check(false);
    const timer = setInterval(() => document.visibilityState === 'visible' && void check(false), CHECK_MS);
    const onVisibility = () => void check(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isOn, loadFolders, send]);

  const setToken = useCallback((next: string) => {
    keepToken(next);
    now.current.token = next;
    // The new token may solve what the old one ran into
    setActivity({});
    try {
      if (next) localStorage.setItem(TOKEN_KEY, next);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      // It then lasts until the app is closed
    }
  }, []);

  const connect = useCallback(
    async (projectId: string, target: GitTarget) => {
      const { folder } = await apiJson<{ folder: GitFolder }>(pathOf(projectId), {
        method: 'PUT',
        body: JSON.stringify(target),
      });
      setFolders((list) => [...(list ?? []).filter((f) => f.projectId !== projectId), folder]);
      await send(folder);
    },
    [send]
  );

  const disconnect = useCallback(async (projectId: string) => {
    await apiJson(pathOf(projectId), { method: 'DELETE' });
    setFolders((list) => list?.filter((f) => f.projectId !== projectId));
    setActivity(({ [projectId]: _gone, ...rest }) => rest);
  }, []);

  return useMemo(
    () => ({ enabled: Boolean(ownerId), folders, token, activity, setToken, connect, disconnect, sync }),
    [activity, connect, disconnect, folders, ownerId, setToken, sync, token]
  );
}

const NONE: GitFolders = {
  enabled: false,
  folders: undefined,
  token: '',
  activity: {},
  setToken: () => {},
  connect: async () => {},
  disconnect: async () => {},
  sync: async () => {},
};

export const GitFoldersContext = createContext<GitFolders>(NONE);
export const useGit = () => useContext(GitFoldersContext);
