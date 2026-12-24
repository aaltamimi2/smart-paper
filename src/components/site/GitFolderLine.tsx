import { useEffect, useState } from 'react';
import { FolderGit2 } from 'lucide-react';
import { apiJson } from '../../lib/paperStore';

interface GitFolder {
  projectId: string;
  repo: string;
  path: string;
  url: string;
  syncedAt: number;
  isPublic: boolean;
  error?: string;
}

const CHECK_MS = 30_000;
/** Shown at once when the reader comes back to a project, so that the page doesn't move under them */
let known: GitFolder[] = [];

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface GitFolderLineProps {
  projectId: string;
  /** Those, and what was said about them, don't go to a public repository */
  hasWordFile: boolean;
}

/** Where coding agents find a project's notes. The server sends them there by itself. */
export function GitFolderLine({ projectId, hasWordFile }: GitFolderLineProps) {
  const [folder, setFolder] = useState(() => known.find((f) => f.projectId === projectId));
  useEffect(() => {
    let active = true;
    const load = () =>
      apiJson<{ folders: GitFolder[] }>('/api/git-folders').then(
        ({ folders }) => {
          known = folders;
          if (active) setFolder(folders.find((f) => f.projectId === projectId));
        },
        () => {}
      );
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), CHECK_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projectId]);

  if (!folder || (!folder.syncedAt && !folder.error)) return null;
  return (
    <p className="git-line quiet">
      <FolderGit2 size={15} aria-hidden="true" />
      <span>
        {folder.error ? (
          <span className="git-line-error">Notes not in git yet: {folder.error}</span>
        ) : (
          <>
            Notes for your coding agents:{' '}
            <a href={folder.url} target="_blank" rel="noreferrer">
              {folder.repo.split('/')[1]}/{folder.path}
            </a>
            , updated {ago(folder.syncedAt)}
            {hasWordFile && folder.isPublic && '. Your Word documents, and what you say about them, stay out of it.'}
          </>
        )}
      </span>
    </p>
  );
}
