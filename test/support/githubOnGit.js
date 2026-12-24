// The part of GitHub's REST API that the notes sync uses, answered from real git repositories on disk.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Reader', GIT_AUTHOR_EMAIL: 'reader@example.com',
  GIT_COMMITTER_NAME: 'Reader', GIT_COMMITTER_EMAIL: 'reader@example.com',
};

/** `repos` is {'owner/name': {isPrivate, files}}. A repository without files has no commits. */
export function githubOnGit(repos, { token = 'good-token' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-notes-'));
  const git = (repo, args, input) =>
    execFileSync('git', args, {
      cwd: path.join(root, repo), input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...IDENTITY },
    }).trimEnd();

  const commitFiles = (repo, files, message = 'Work', branch = 'main') => {
    let head = '';
    try {
      head = git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
      git(repo, ['read-tree', head]);
    } catch {
      git(repo, ['read-tree', '--empty']);
    }
    for (const [name, content] of Object.entries(files)) {
      const sha = git(repo, ['hash-object', '-w', '--stdin'], content);
      git(repo, ['update-index', '--add', '--cacheinfo', `100644,${sha},${name}`]);
    }
    const commit = git(repo, ['commit-tree', git(repo, ['write-tree']), ...(head ? ['-p', head] : []), '-m', message]);
    git(repo, ['update-ref', `refs/heads/${branch}`, commit]);
    return commit;
  };

  for (const [repo, { files }] of Object.entries(repos)) {
    fs.mkdirSync(path.join(root, repo), { recursive: true });
    git(repo, ['init', '-q', '--bare', '-b', 'main']);
    if (files) commitFiles(repo, files, 'First commit');
  }

  /** Lets a test act between the app's requests */
  const hooks = { beforeUpdate: null, protected: false };
  const calls = [];

  const answer = (method, url, authorization, body) => {
    if (authorization !== `Bearer ${token}`) return [401, { message: 'Bad credentials' }];
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/user/repos') {
      return [200, Object.entries(repos).map(([full_name, r]) => ({ full_name, private: r.isPrivate, permissions: { push: true } }))];
    }
    const [, owner, name, rest = ''] = pathname.match(/^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/) ?? [];
    const repo = `${owner}/${name}`;
    if (!repos[repo]) return [404, { message: 'Not Found' }];
    if (!rest) return [200, { private: repos[repo].isPrivate, default_branch: 'main' }];
    const branchOf = (prefix) => decodeURIComponent(rest.slice(prefix.length));
    const tip = (branch) => {
      try {
        return git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
      } catch {
        return null;
      }
    };
    if (method === 'GET' && rest.startsWith('git/ref/heads/')) {
      if (!tip('main')) return [409, { message: 'Git Repository is empty.' }];
      const sha = tip(branchOf('git/ref/heads/'));
      return sha ? [200, { object: { sha } }] : [404, { message: 'Not Found' }];
    }
    if (method === 'GET' && rest.startsWith('git/commits/')) {
      return [200, { tree: { sha: git(repo, ['rev-parse', `${rest.split('/')[2]}^{tree}`]) } }];
    }
    if (method === 'GET' && rest.startsWith('git/trees/')) {
      const args = ['ls-tree', '-z', ...(searchParams.get('recursive') ? ['-r', '-t'] : []), rest.split('/')[2]];
      const tree = git(repo, args).split('\0').filter(Boolean).map((line) => {
        const [, mode, type, sha, name] = line.match(/^(\d+) (\w+) (\w+)\t([\s\S]*)$/);
        return { mode, type, sha, path: name };
      });
      return [200, { tree, truncated: false }];
    }
    if (method === 'GET' && rest.startsWith('git/blobs/')) {
      const content = Buffer.from(execFileSync('git', ['cat-file', 'blob', rest.split('/')[2]], { cwd: path.join(root, repo) }));
      return [200, { content: content.toString('base64').replace(/.{60}/g, '$&\n'), encoding: 'base64' }];
    }
    if (method === 'POST' && rest === 'git/trees') {
      git(repo, ['read-tree', body.base_tree]);
      for (const entry of body.tree) {
        if (entry.sha === null) {
          git(repo, ['update-index', '--index-info'], `0 ${'0'.repeat(40)}\t${entry.path}\n`);
        } else {
          const sha = git(repo, ['hash-object', '-w', '--stdin'], entry.content);
          git(repo, ['update-index', '--add', '--cacheinfo', `${entry.mode},${sha},${entry.path}`]);
        }
      }
      return [201, { sha: git(repo, ['write-tree']) }];
    }
    if (method === 'POST' && rest === 'git/commits') {
      return [201, { sha: git(repo, ['commit-tree', body.tree, ...body.parents.flatMap((p) => ['-p', p]), '-m', body.message]) }];
    }
    if (method === 'POST' && rest === 'git/refs') {
      if (tip(body.ref.replace('refs/heads/', ''))) return [422, { message: 'Reference already exists' }];
      git(repo, ['update-ref', body.ref, body.sha]);
      return [201, {}];
    }
    if (method === 'PATCH' && rest.startsWith('git/refs/heads/')) {
      hooks.beforeUpdate?.();
      if (hooks.protected) return [422, { message: 'Repository rule violations found: Changes must be made through a pull request.' }];
      const branch = branchOf('git/refs/heads/');
      try {
        git(repo, ['merge-base', '--is-ancestor', tip(branch), body.sha]);
      } catch {
        return [422, { message: 'Update is not a fast forward' }];
      }
      git(repo, ['update-ref', `refs/heads/${branch}`, body.sha]);
      return [200, {}];
    }
    return [404, { message: `Not Found: ${method} ${pathname}` }];
  };

  return {
    hooks,
    calls,
    git,
    commitFiles,
    /** Path to text for everything on a branch */
    read(repo, branch = 'main') {
      const names = git(repo, ['ls-tree', '-r', '-z', '--name-only', branch]).split('\0').filter(Boolean);
      return Object.fromEntries(names.map((n) => [n, execFileSync('git', ['cat-file', 'blob', `${branch}:${n}`], { cwd: path.join(root, repo), encoding: 'utf8' })]));
    },
    handle(method, url, authorization, body) {
      calls.push(`${method} ${new URL(url).pathname}`);
      const [status, data] = answer(method, url, authorization, body ? JSON.parse(body) : undefined);
      return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
