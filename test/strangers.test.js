// What somebody else can reach: nothing under /api, and with a shared link only what it is for

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const ME = 'me@example.com';
const OTHER = 'other@example.com';
const PERSONAL = { shelf: 'read', rating: 4.5, startedOn: '2026-12-19', finishedOn: '2026-12-22', tags: ['mine'], openedAt: 1_798_000_000_000 };

let env;
beforeEach(() => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('cloudflare/schema.sql'));
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  env = { DB: { prepare: (sql) => statement(sql) }, BLOBS: { get: async () => null, put: async () => {}, delete: async () => {} } };
});

const signedIn = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') } }) });
async function ask(path, { method = 'GET', who = ME, body } = {}) {
  const response = await signedIn(new Request(`http://localhost${path}`, { method, headers: { 'x-who': who }, body: body && JSON.stringify(body) }), env);
  return { status: response.status, ...(await response.json()) };
}
const add = (id, who) =>
  ask('/api/papers', { method: 'POST', who, body: { paper: { id, title: id, sourceType: 'pdf', sourceRef: 'x.pdf', status: 'ready', segments: [], createdAt: 1, updatedAt: 1 } } });
const share = (body, who) => ask('/api/preview-links', { method: 'POST', who, body });

test('a link to the library lists the papers of its owner alone, without what they noted for themselves', async () => {
  await add('mine', ME);
  await add('theirs', OTHER);
  await ask('/api/papers/mine/reading', { method: 'PATCH', body: { patch: PERSONAL } });
  const { papers: own } = await ask('/api/papers');
  assert.deepEqual(Object.keys(PERSONAL).filter((field) => !own[0][field]), [], 'the library itself has them');

  const { link } = await share({ scope: 'library' });
  const { papers } = await ask(`/preview-api/${link.token}/papers`);
  const { paper: latest } = await ask(`/preview-api/${link.token}/latest`);
  const { paper: opened } = await ask(`/preview-api/${link.token}/papers/mine`);
  assert.deepEqual(papers.map((p) => p.id), ['mine']);
  for (const paper of [papers[0], latest, opened]) {
    assert.equal(paper.id, 'mine');
    assert.equal(paper.ownerId, 'preview');
    assert.deepEqual(Object.keys(PERSONAL).filter((field) => field in paper), []);
  }
  for (const path of ['', '/assets', '/original']) assert.equal((await ask(`/preview-api/${link.token}/papers/theirs${path}`)).status, 404, path);
});

test('a link to one paper opens no other, and nobody can make one for a paper of somebody else', async () => {
  await add('shared', ME);
  await add('private', ME);
  await add('theirs', OTHER);
  const { link } = await share({ scope: 'paper', paperId: 'shared' });
  assert.equal((await ask(`/preview-api/${link.token}/papers/shared`)).status, 200);
  assert.deepEqual((await ask(`/preview-api/${link.token}/papers`)).papers.map((p) => p.id), ['shared']);
  for (const path of ['', '/assets', '/assets/page_1', '/original']) assert.equal((await ask(`/preview-api/${link.token}/papers/private${path}`)).status, 403, path);

  assert.equal((await share({ scope: 'paper', paperId: 'theirs' })).status, 404);
  assert.deepEqual((await ask('/api/preview-links')).links.map((l) => l.paperId), ['shared']);
});

test('a new link ends the one before, and only its owner can end it', async () => {
  await add('mine', ME);
  const { link: old } = await share({ scope: 'library' });
  const opens = async ({ token }) => (await ask(`/preview-api/${token}/papers`)).status;
  assert.equal(await opens(old), 200);
  const { link } = await share({ scope: 'library', rotate: true });
  assert.deepEqual([await opens(old), await opens(link)], [404, 200]);

  const end = (who) => ask(`/api/preview-links/${link.token}`, { method: 'DELETE', who });
  assert.deepEqual([(await end(OTHER)).status, await opens(link)], [404, 200]);
  assert.deepEqual([(await end(ME)).status, await opens(link)], [200, 404]);
});

/** Every address under /api that the worker's code names, so that a route added later is in it too */
function apiPaths() {
  const code = ['cloudflare/worker.js', ...fs.readdirSync(new URL('../server/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `server/${f}`)]
    .map(read)
    .join('\n')
    .replaceAll('\\/', '/');
  const named = (pattern) => [...new Set([...code.matchAll(pattern)].map((m) => m[1]))];
  const parts = named(/segs\[3\] === '([\w-]+)'/g);
  const parents = named(/segs\[1\] === '([\w-]+)'/g).map((name) => `/api/${name}`);
  return [
    ...named(/(?<=['`^ ])(\/api\/[\w/-]+)/g),
    ...parents.flatMap((path) => [path, `${path}/x`, ...parts.flatMap((part) => [`${path}/x/${part}`, `${path}/x/${part}/y`])]),
    '/api/structures/CID:1',
    '/api/route-added-later',
  ];
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('every API path but the health check refuses strangers, before it reads what they sent', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const outside = [];
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/cdn-cgi/access/certs')) return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256' }] });
    outside.push(String(url));
    return new Response('', { status: 503 });
  };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const badge = (email) => {
    const signed = `${encode({ alg: 'RS256', kid: 'k' })}.${encode({ iss: 'https://team.example', aud: ['app'], exp: Date.now() / 1000 + 600, email })}`;
    return { 'cf-access-jwt-assertion': `${signed}.${crypto.sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}` };
  };
  await add('shared', ME);
  const { link } = await share({ scope: 'paper', paperId: 'shared' });
  Object.assign(env, { ALLOWED_EMAILS: ME, CF_ACCESS_TEAM_DOMAIN: 'team.example', CF_ACCESS_AUD: 'app', OPENROUTER_API_KEY: 'key', ELEVENLABS_API_KEY: 'key' });

  const worker = createWorkerHandler();
  const status = async (method, path, headers, settings) => {
    const body = method === 'GET' || method === 'DELETE' ? undefined : '{not json';
    return (await worker(new Request(`http://localhost${path}`, { method, headers, body }), { ...env, ...settings })).status;
  };
  assert.equal(await status('GET', '/api/health', {}), 200);
  assert.equal(await status('GET', '/api/papers', badge(ME)), 200, 'the badge itself is good');

  const paths = apiPaths();
  for (const known of ['/api/ask', '/api/feed/hot', '/api/papers', '/api/papers/x/film', '/api/projects/x/ask', '/api/queue']) assert.ok(paths.includes(known), known);
  const stranger = badge('stranger@example.com');
  for (const path of paths) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      if (path === '/api/health' && method === 'GET') continue;
      const what = `${method} ${path}`;
      assert.equal(await status(method, path, {}), 401, `${what} signed out`);
      assert.equal(await status(method, path, stranger), 403, `${what} for another account`);
      const withPaperLink = await status(method, path, { 'x-preview-token': link.token }, { AGENT_PREVIEW_HOST: 'true' });
      assert.equal(withPaperLink, path.startsWith('/api/preview-links') ? 403 : 401, `${what} with a link to one paper`);
    }
  }
  assert.deepEqual(outside, []);
});
