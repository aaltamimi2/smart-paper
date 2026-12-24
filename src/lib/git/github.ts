/** Commits a folder of notes to a GitHub repository, all files in one commit. */

import { filesOfIndex, INDEX_FILE, type FolderFiles } from './notesFolder.ts';

const API = 'https://api.github.com';
const ATTEMPTS = 4;

export type GitProblem = 'token' | 'access' | 'public' | 'empty' | 'folder' | 'protected' | 'network' | 'other';

export class GitError extends Error {
  problem: GitProblem;
  constructor(problem: GitProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

export interface GitTarget {
  /** owner/name */
  repo: string;
  /** Empty for the repository's default branch */
  branch: string;
  folder: string;
  /** Whether notes may go where everyone can read them */
  allowPublic: boolean;
}

export interface SyncResult {
  /** False when the folder already had these notes */
  changed: boolean;
  commit: string;
  branch: string;
}

interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function gitSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  const hash = await crypto.subtle.digest('SHA-1', all);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

function api(token: string) {
  return async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    let resp: Response;
    try {
      resp = await fetch(API + path, {
        method,
        headers: {
          // GitHub refuses requests without one
          'User-Agent': 'smart-paper',
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new GitError('network', 'GitHub could not be reached.');
    }
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data as T;
    const message = String(data?.message ?? '');
    if (resp.status === 401) {
      throw new GitError('token', 'GitHub no longer accepts the saved token.');
    }
    if (resp.status === 429 || (resp.status === 403 && /rate limit/i.test(message))) {
      throw new GitError('network', 'GitHub asked to wait.');
    }
    throw new ApiError(resp.status, message);
  };
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function decodeBase64(text: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
}

/**
 * Makes the folder match the notes. `load` is called again when someone pushed in the meantime, so that
 * older notes can't go over newer ones.
 */
export async function syncFolder(
  token: string,
  target: GitTarget,
  projectId: string,
  load: (isPublic: boolean) => Promise<FolderFiles>,
  message: string
): Promise<SyncResult> {
  const call = api(token);
  const base = `/repos/${encodePath(target.repo)}`;
  const { repo, folder } = target;

  try {
    const info = await call<{ private: boolean; default_branch: string }>(base);
    if (!info.private && !target.allowPublic) {
      throw new GitError('public', `${repo} is public, and notes are not allowed in a public repository.`);
    }
    const branch = target.branch || info.default_branch;
    const headOf = async (name: string) =>
      (await call<{ object: { sha: string } }>(`${base}/git/ref/heads/${encodePath(name)}`)).object.sha;

    for (let attempt = 1; ; attempt += 1) {
      let head: string;
      let isNewBranch = false;
      try {
        head = await headOf(branch);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404 || branch === info.default_branch) throw err;
        head = await headOf(info.default_branch);
        isNewBranch = true;
      }
      const rootTree = (await call<{ tree: { sha: string } }>(`${base}/git/commits/${head}`)).tree.sha;
      const files = await load(!info.private);

      // Walk down to the folder, since the whole tree of a big repository would be cut short
      const treeAt = async (sha: string, deep = false) =>
        call<{ tree: TreeEntry[]; truncated: boolean }>(`${base}/git/trees/${sha}${deep ? '?recursive=1' : ''}`);
      let folderSha: string | null = rootTree;
      for (const part of folder.split('/')) {
        const entry: TreeEntry | undefined = (await treeAt(folderSha)).tree.find((e) => e.path === part);
        if (entry && entry.type !== 'tree') {
          throw new GitError('folder', `${folder} can't be used, because ${part} is a file in ${repo}.`);
        }
        folderSha = entry?.sha ?? null;
        if (!folderSha) break;
      }

      const present = new Map<string, string>();
      if (folderSha) {
        for (const entry of (await treeAt(folderSha, true)).tree) {
          if (entry.type === 'blob') present.set(entry.path, entry.sha);
        }
      }
      const indexSha = present.get(INDEX_FILE);
      let owned: string[] = [];
      if (indexSha) {
        const blob = await call<{ content: string }>(`${base}/git/blobs/${indexSha}`);
        const listed = filesOfIndex(decodeBase64(blob.content), projectId);
        if (!listed) throw new GitError('folder', `${folder} in ${repo} already holds something else.`);
        owned = listed;
      } else if (Object.keys(files).some((path) => present.has(path))) {
        throw new GitError('folder', `${folder} in ${repo} already has files of its own.`);
      }

      const tree: { path: string; mode: '100644'; type: 'blob'; content?: string; sha?: null }[] = [];
      for (const [path, content] of Object.entries(files)) {
        if (present.get(path) !== (await gitSha(content))) {
          tree.push({ path: `${folder}/${path}`, mode: '100644', type: 'blob', content });
        }
      }
      for (const path of owned) {
        if (!(path in files) && present.has(path)) {
          tree.push({ path: `${folder}/${path}`, mode: '100644', type: 'blob', sha: null });
        }
      }
      if (tree.length === 0) return { changed: false, commit: head, branch };

      const newTree = await call<{ sha: string }>(`${base}/git/trees`, 'POST', { base_tree: rootTree, tree });
      const commit = await call<{ sha: string }>(`${base}/git/commits`, 'POST', {
        message,
        tree: newTree.sha,
        parents: [head],
      });
      try {
        if (isNewBranch) {
          await call(`${base}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: commit.sha });
        } else {
          await call(`${base}/git/refs/heads/${encodePath(branch)}`, 'PATCH', { sha: commit.sha, force: false });
        }
        return { changed: true, commit: commit.sha, branch };
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        const moved = /fast.forward|already exists|is at .* but expected/i.test(err.message) || err.status === 409;
        if (moved && attempt < ATTEMPTS) continue;
        if (!moved && /protected|rule|pull request/i.test(err.message)) {
          throw new GitError('protected', `${branch} in ${repo} only takes pull requests.`);
        }
        throw err;
      }
    }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 409 && /empty/i.test(err.message)) {
      throw new GitError('empty', `${repo} has no commits yet.`);
    }
    if (err.status === 403 || err.status === 404) {
      throw new GitError('access', `The saved token can't write to ${repo}. It needs that repository, with Contents set to Read and write.`);
    }
    throw new GitError('other', `GitHub refused the notes: ${err.message || err.status}`);
  }
}
