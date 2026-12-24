/** Commits a folder of notes to a GitHub repository from the browser, all files in one commit. */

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
  /** The reader agreed that everyone can read the notes */
  allowPublic: boolean;
}

export interface GitRepo {
  repo: string;
  isPrivate: boolean;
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

/** owner/name from a name or a pasted github.com address, or null. */
export function readRepo(text: string): string | null {
  const path = text.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\/|^git@github\.com:/i, '');
  const match = path.match(/^([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/);
  return match && !/^\.+$/.test(match[2]) ? `${match[1]}/${match[2]}` : null;
}

/** A folder path without leading or doubled slashes, or null when it can't be one. */
export function readFolder(text: string): string | null {
  const parts = text.trim().split('/').map((p) => p.trim()).filter(Boolean);
  const bad = parts.some((p) => /^\.+$/.test(p) || p.toLowerCase() === '.git' || /[\\:*?"<>|\x00-\x1f]/.test(p));
  return parts.length === 0 || bad ? null : parts.join('/');
}

/** The page that makes a token for this. GitHub can't fill in the repository, so the reader picks it there. */
export function tokenPageUrl(owner?: string): string {
  const params = new URLSearchParams({
    name: 'Smart Paper notes',
    description: 'Lets Smart Paper save reading notes in the repositories you pick',
    expires_in: '366',
    contents: 'write',
  });
  if (owner) params.set('target_name', owner);
  return `https://github.com/settings/personal-access-tokens/new?${params}`;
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
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new GitError('network', 'GitHub could not be reached. The notes will be sent next time.');
    }
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) return data as T;
    const message = String(data?.message ?? '');
    if (resp.status === 401) {
      throw new GitError('token', 'GitHub no longer accepts this token. Add a new one.');
    }
    if (resp.status === 429 || (resp.status === 403 && /rate limit/i.test(message))) {
      throw new GitError('network', 'GitHub asked to wait. The notes will be sent next time.');
    }
    throw new ApiError(resp.status, message);
  };
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** The repositories a token was given, most recently used first. */
export async function listRepos(token: string): Promise<GitRepo[]> {
  const repos = await api(token)<{ full_name: string; private: boolean; permissions?: { push?: boolean } }[]>(
    '/user/repos?per_page=100&sort=pushed'
  );
  return repos.filter((r) => r.permissions?.push).map((r) => ({ repo: r.full_name, isPrivate: r.private }));
}

function decodeBase64(text: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
}

/**
 * Makes the folder match the notes. `load` is called again when someone pushed in the meantime, so that a slow
 * device can't put older notes over newer ones.
 */
export async function syncFolder(
  token: string,
  target: GitTarget,
  projectId: string,
  load: () => Promise<FolderFiles>,
  message: string
): Promise<SyncResult> {
  const call = api(token);
  const base = `/repos/${encodePath(target.repo)}`;
  const { repo, folder } = target;

  try {
    const info = await call<{ private: boolean; default_branch: string }>(base);
    if (!info.private && !target.allowPublic) {
      throw new GitError('public', `${repo} is public, so anyone could read your notes there.`);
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
      const files = await load();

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
        if (!listed) throw new GitError('folder', `${folder} in ${repo} already holds something else. Pick another folder.`);
        owned = listed;
      } else if (Object.keys(files).some((path) => present.has(path))) {
        throw new GitError('folder', `${folder} in ${repo} already has files of its own. Pick another folder.`);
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
          throw new GitError('protected', `${branch} in ${repo} only takes pull requests. Pick another branch for the notes.`);
        }
        throw err;
      }
    }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 409 && /empty/i.test(err.message)) {
      throw new GitError('empty', `${repo} has no commits yet. Add a first one, such as a README, then sync.`);
    }
    if (err.status === 403 || err.status === 404) {
      throw new GitError('access', `This token can't write to ${repo}. Give it the repository, with Contents set to Read and write.`);
    }
    throw new GitError('other', `GitHub refused the notes: ${err.message || err.status}`);
  }
}
