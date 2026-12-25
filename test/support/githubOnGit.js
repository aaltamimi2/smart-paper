// The part of GitHub's REST API that the notes sync uses, answered from real git repositories on disk.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Reader', GIT_AUTHOR_EMAIL: 'reader@example.com',
  GIT_COMMITTER_NAME: 'Reader', GIT_COMMITTER_EMAIL: 'reader@example.com',
};

// Starting git costs far more than what it does here, so what belongs together goes to one process.

const gitBytes = (dir, args, input) =>
  execFileSync('git', args, {
    cwd: dir, input, maxBuffer: Infinity, stdio: ['pipe', 'pipe', 'pipe'],
    // Newer versions of git may keep branches in another format, which tipOf can't read
    env: { ...process.env, ...IDENTITY, GIT_DEFAULT_REF_FORMAT: 'files' },
  });
const gitText = (dir, args, input) => gitBytes(dir, args, input).toString().trimEnd();

/** The commit a branch points to, or null. Nothing here packs branches, so each is a file. */
function tipOf(dir, branch) {
  try {
    return fs.readFileSync(path.join(dir, 'refs/heads', branch), 'utf8').trim();
  } catch {
    return null;
  }
}

/** Stores the texts and returns their ids */
function storeBlobs(dir, texts) {
  if (!texts.length) return [];
  const input = texts.map((text, i) => `blob\nmark :${i + 1}\ndata ${Buffer.byteLength(text)}\n${text}\nget-mark :${i + 1}\n`);
  // Without the limit it would start a second process to unpack them
  return gitText(dir, ['-c', 'fastimport.unpackLimit=1', 'fast-import', '--quiet'], input.join('')).split('\n');
}

function readBlobs(dir, shas) {
  const out = gitBytes(dir, ['cat-file', '--batch'], shas.map((sha) => `${sha}\n`).join(''));
  let at = 0;
  return shas.map(() => {
    const start = out.indexOf('\n', at) + 1;
    const end = start + Number(out.toString('utf8', at, start).split(' ')[2]);
    at = end + 1;
    return out.toString('utf8', start, end);
  });
}

/** `entries` are GitHub's: a path with its mode and content, or with a null sha to delete it. */
function writeTree(dir, base, entries) {
  gitText(dir, ['read-tree', base]);
  const kept = entries.filter((e) => e.sha !== null);
  const shas = storeBlobs(dir, kept.map((e) => e.content));
  const added = kept.flatMap((e, i) => ['--cacheinfo', `${e.mode},${shas[i]},${e.path}`]);
  const deleted = entries.filter((e) => e.sha === null).map((e) => `0 ${'0'.repeat(40)}\t${e.path}\n`);
  // Only --cacheinfo refuses a file where a folder is, so --index-info gets just the deletions
  gitText(dir, ['update-index', '--add', ...added, '--index-info'], deleted.join(''));
  return gitText(dir, ['write-tree']);
}

function commitTo(dir, files, message = 'Work', branch = 'main') {
  const head = tipOf(dir, branch);
  const tree = writeTree(dir, head ?? '--empty', Object.entries(files).map(([name, content]) => ({ path: name, mode: '100644', content })));
  const commit = gitText(dir, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', message]);
  gitText(dir, ['update-ref', `refs/heads/${branch}`, commit]);
  return commit;
}

/** Repositories to copy, by the files they start with, since most tests start from the same ones */
const prepared = new Map();
let preparedRoot;

function preparedRepo(files) {
  const key = JSON.stringify(files);
  if (!prepared.has(key)) {
    if (!preparedRoot) {
      preparedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'git-notes-prepared-'));
      process.on('exit', () => fs.rmSync(preparedRoot, { recursive: true, force: true }));
    }
    const dir = path.join(preparedRoot, String(prepared.size));
    fs.mkdirSync(dir);
    // No template, whose sample hooks would be copied each time
    gitText(dir, ['init', '-q', '--bare', '--template=', '-b', 'main']);
    if (files) commitTo(dir, files, 'First commit');
    prepared.set(key, dir);
  }
  return prepared.get(key);
}

/** `repos` is {'owner/name': {isPrivate, files}}. A repository without files has no commits. */
export function githubOnGit(repos, { token = 'good-token' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-notes-'));
  const dirOf = (repo) => path.join(root, repo);
  const git = (repo, args, input) => gitText(dirOf(repo), args, input);

  for (const [repo, { files }] of Object.entries(repos)) {
    fs.cpSync(preparedRepo(files), dirOf(repo), { recursive: true });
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
    const tip = (branch) => tipOf(dirOf(repo), branch);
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
      const content = gitBytes(dirOf(repo), ['cat-file', 'blob', rest.split('/')[2]]);
      return [200, { content: content.toString('base64').replace(/.{60}/g, '$&\n'), encoding: 'base64' }];
    }
    if (method === 'POST' && rest === 'git/trees') {
      return [201, { sha: writeTree(dirOf(repo), body.base_tree, body.tree) }];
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
    commitFiles: (repo, ...rest) => commitTo(dirOf(repo), ...rest),
    /** Path to text for everything on a branch */
    read(repo, branch = 'main') {
      const lines = git(repo, ['ls-tree', '-r', '-z', branch]).split('\0').filter(Boolean);
      const files = lines.map((line) => line.match(/^\d+ \w+ (\w+)\t([\s\S]*)$/));
      const texts = readBlobs(dirOf(repo), files.map(([, sha]) => sha));
      return Object.fromEntries(files.map(([, , name], i) => [name, texts[i]]));
    },
    handle(method, url, authorization, body) {
      calls.push(`${method} ${new URL(url).pathname}`);
      const [status, data] = answer(method, url, authorization, body ? JSON.parse(body) : undefined);
      return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
