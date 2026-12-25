// Who gets in: what a token from Cloudflare Access must be on the site, and a shared link on the preview site.
// The tokens are signed by a key made here, and a stand-in answers for the address where Access keeps its keys.
// The refusals of the commonest false tokens are in cloudflare.test.js, and what a link shows in strangers.test.js.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { clearJwksCache } from '../cloudflare/auth.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { createBlobs, createDatabase } from './support/storage.js';

const ME = 'me@example.com';
const OTHER = 'other@example.com';
const TEAM = 'team.example';
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const LINK = 'l'.repeat(32);
const worker = createWorkerHandler();
const realFetch = globalThis.fetch;

async function makeKey(kid) {
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  return { kid, privateKey: pair.privateKey, jwk: { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid } };
}
const key = await makeKey('first');
const laterKey = await makeKey('second');

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const inSeconds = (seconds) => Math.floor(Date.now() / 1000) + seconds;

/** A token as Access makes them, but for the `claims` and `header` given. A claim that is undefined is left out. */
async function sign(claims = {}, header = {}, { privateKey } = key) {
  const signed = `${encode({ alg: 'RS256', kid: 'first', ...header })}.${encode({ iss: `https://${TEAM}`, aud: ['app'], exp: inSeconds(600), email: ME, ...claims })}`;
  return `${signed}.${Buffer.from(await crypto.subtle.sign(RSA, privateKey, Buffer.from(signed))).toString('base64url')}`;
}

let certs;
let asked;
let site;
let previewSite;
beforeEach(() => {
  clearJwksCache();
  asked = [];
  certs = () => Response.json({ keys: [key.jwk] });
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    assert.equal(String(url), CERTS);
    return certs();
  };
  const storage = { DB: createDatabase().DB, BLOBS: createBlobs(), ALLOWED_EMAILS: ME, ASSETS: { fetch: async () => new Response('the app') } };
  site = { ...storage, CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: 'app' };
  previewSite = { ...storage, AGENT_PREVIEW_HOST: 'true' };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const visit = (env, path, headers = {}, options = {}) => worker(new Request(`http://localhost${path}`, { headers, ...options }), env);
const withToken = (token) => ({ 'cf-access-jwt-assertion': token });
const enter = async (headers, env = site) => (await visit(env, '/api/auth/check', headers)).status;

/** What comes back for each token, by its name, to be compared with what should */
async function answers(tokens, env = site) {
  const statuses = {};
  for (const [what, token] of Object.entries(tokens)) statuses[what] = await enter(withToken(await token), env);
  return statuses;
}

test('a token gets in with every form of its claims that Access uses, and the app learns whose it is', async () => {
  const response = await visit(site, '/api/auth/check', withToken(await sign()));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authorized: true, uid: ME, email: ME, displayName: 'me', photoURL: null, authMode: 'cloudflare' });
  const good = {
    'the audience as plain text': sign({ aud: 'app' }),
    'more audiences than ours': sign({ aud: ['another', 'app'] }),
    'spaces and capitals in the email': sign({ email: ' Me@Example.COM ' }),
    'a start a moment ahead, as clocks differ': sign({ nbf: inSeconds(30) }),
    'no name of the key': sign({}, { kid: undefined }),
  };
  assert.deepEqual(await answers(good), Object.fromEntries(Object.keys(good).map((what) => [what, 200])));
});

test('a token that is not whole, not valid now, not for this app or changed is refused', async () => {
  const good = await sign();
  const [head, , signature] = good.split('.');
  const stranger = await sign({ email: 'stranger@example.com' });
  const changed = `${head}.${encode({ iss: `https://${TEAM}`, aud: ['app'], exp: inSeconds(600), email: ME })}.${stranger.split('.')[2]}`;
  const bad = {
    'not a token': 'hello',
    'without its signature': good.slice(0, good.lastIndexOf('.')),
    'with an empty signature': good.slice(0, good.lastIndexOf('.') + 1),
    'with something after its signature': `${good}.more`,
    'not readable': `!!.??.${signature}`,
    'nothing in its parts': `${encode(null)}.${encode(null)}.${signature}`,
    'no claims': `${head}.${encode(null)}.${signature}`,
    'says that it needs no signature': sign({}, { alg: 'none' }),
    'no algorithm': sign({}, { alg: undefined }),
    'the email of the owner put into the token of a stranger': changed,
    'not active yet': sign({ nbf: inSeconds(120) }),
    'no end': sign({ exp: undefined }),
    'an end in words': sign({ exp: '9999999999' }),
    'ends now': sign({ exp: inSeconds(0) }),
    'no issuer': sign({ iss: undefined }),
    'an issuer that starts like ours': sign({ iss: `https://${TEAM}.evil.example` }),
    'no audience': sign({ aud: undefined }),
    'an empty audience': sign({ aud: [] }),
    'an audience that starts like ours': sign({ aud: 'app2' }),
  };
  assert.deepEqual(await answers(bad), Object.fromEntries(Object.keys(bad).map((what) => [what, 401])));
});

test('only an email on the list gets in, and none when the list is empty', async () => {
  const bad = { none: sign({ email: undefined }), empty: sign({ email: ' ' }), other: sign({ email: OTHER }), longer: sign({ email: `${ME}.evil.example` }) };
  assert.deepEqual(await answers(bad), { none: 403, empty: 403, other: 403, longer: 403 });

  const tokens = { mine: sign(), other: sign({ email: OTHER }), none: sign({ email: undefined }) };
  assert.deepEqual(await answers(tokens, { ...site, ALLOWED_EMAILS: ` ${ME.toUpperCase()} ;; ${OTHER}, ` }), { mine: 200, other: 200, none: 403 });
  assert.deepEqual(await answers(tokens, { ...site, ALLOWED_EMAILS: OTHER }), { mine: 403, other: 200, none: 403 });
  for (const list of [undefined, '', ' ;, ']) {
    assert.deepEqual(await answers(tokens, { ...site, ALLOWED_EMAILS: list }), { mine: 503, other: 503, none: 503 }, `the list ${list}`);
  }
});

test('the site refuses everybody while it lacks the address of Access', async () => {
  const tokens = { mine: sign(), signedOut: '' };
  assert.deepEqual(await answers(tokens, { ...site, CF_ACCESS_TEAM_DOMAIN: ' ' }), { mine: 503, signedOut: 503 });
  assert.deepEqual(await answers(tokens, { ...site, CF_ACCESS_TEAM_DOMAIN: `https://${TEAM}/` }), { mine: 200, signedOut: 401 });
});

test('the name of this app at Access can be several, and without one the token of any app gets in', async () => {
  const tokens = { mine: sign(), anotherApp: sign({ aud: ['another'] }), signedOut: '' };
  assert.deepEqual(await answers(tokens, { ...site, CF_ACCESS_AUD: 'old, app' }), { mine: 200, anotherApp: 401, signedOut: 401 });
  for (const aud of [undefined, '', ' , ']) {
    assert.deepEqual(await answers(tokens, { ...site, CF_ACCESS_AUD: aud }), { mine: 200, anotherApp: 200, signedOut: 401 }, `the setting ${aud}`);
  }
});

test('a key that Access began to use since is fetched, and one it never had is refused', async () => {
  const later = () => sign({}, { kid: 'second' }, laterKey);
  assert.deepEqual(await answers({ first: sign(), again: sign() }), { first: 200, again: 200 });
  assert.equal(asked.length, 1, 'the keys are kept');
  assert.deepEqual(await answers({ later: later(), underAnotherName: sign({}, { kid: 'second' }), underTheFirst: sign({}, {}, laterKey) }), {
    later: 401,
    underAnotherName: 401,
    underTheFirst: 401,
  });

  certs = () => Response.json({ keys: [key.jwk, laterKey.jwk] });
  assert.deepEqual(await answers({ later: later(), first: sign() }), { later: 200, first: 200 });
});

test('nobody gets in while the keys of Access can’t be had', async () => {
  for (const answer of [() => new Response('', { status: 500 }), () => new Response('not json'), () => Promise.reject(new TypeError('no network'))]) {
    certs = answer;
    assert.equal(await enter(withToken(await sign())), 503);
  }
  certs = () => Response.json({});
  assert.equal(await enter(withToken(await sign())), 401);
});

test('the token is taken from the header, or else from the first cookie that has one', async () => {
  const good = await sign();
  const cookie = (text) => ({ cookie: text });
  assert.equal(await enter(cookie(`a; CF_Authorization=; CF_Authorization = ${good} `)), 200);
  assert.equal(await enter({ ...withToken('false'), ...cookie(`CF_Authorization=${good}`) }), 401);
  for (const text of ['CF_Authorization', 'CF_Authorization=', `XCF_Authorization=${good}`, `cf_authorization=${good}`]) assert.equal(await enter(cookie(text)), 401, text);
  assert.equal(await enter(cookie('CF_Authorization=a%zz')), 500);
});

const saveLink = (token, { owner = ME, scope = 'library', paper = null, active = 1 } = {}) =>
  site.DB.prepare('INSERT INTO preview_tokens (token, owner_id, scope, paper_id, active, created_at) VALUES (?, ?, ?, ?, ?, 1)').bind(token, owner, scope, paper, active).run();
const page = async (path, headers, env = previewSite) => {
  const response = await visit(env, path, headers);
  return { status: response.status, text: await response.text(), cookies: response.headers.getSetCookie(), cache: response.headers.get('cache-control') };
};
const CLEARED = ['sp_agent_token', 'sp_preview_gate'].map((name) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

test('a link opens the preview site alone, and a token from Access the main site alone', async () => {
  await saveLink(LINK);
  const response = await visit(previewSite, '/api/auth/check', { 'x-preview-token': LINK });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authorized: true, uid: ME, email: ME, displayName: 'me', photoURL: null, authMode: 'agent-preview' });
  assert.equal(await enter({ cookie: `sp_agent_token=${LINK}` }, previewSite), 200);
  assert.equal((await visit(previewSite, `/api/auth/check?preview=${LINK}`)).status, 200);

  assert.equal(await enter({ 'x-preview-token': LINK, cookie: `sp_agent_token=${LINK}; sp_preview_gate=${LINK}` }), 401);
  assert.equal((await visit(site, `/api/auth/check?preview=${LINK}`)).status, 401);
  assert.equal(await enter(withToken(await sign()), previewSite), 401);
  assert.equal(await enter({ cookie: `CF_Authorization=${await sign()}` }, previewSite), 401);
});

test('the preview site is locked without a link, and with one that was revoked, is broken or is of somebody not on the list', async () => {
  const [revoked, others, noOwner] = ['r', 'o', 'n'].map((letter) => letter.repeat(32));
  await saveLink(LINK, { owner: 'Me@Example.com' });
  await saveLink(revoked, { active: 0 });
  await saveLink(others, { owner: OTHER });
  await saveLink(noOwner, { owner: '' });

  const cases = [
    ['', { api: 401, page: 401 }],
    ['too-short', { api: 401, page: 404 }],
    ['a%zz', { api: 401, page: 404 }],
    ['u'.repeat(32), { api: 401, page: 404 }],
    [revoked, { api: 401, page: 404 }],
    [others, { api: 403, page: 404 }],
    [noOwner, { api: 403, page: 404 }],
    [LINK, { api: 200, page: 200 }],
  ];
  for (const [token, expected] of cases) {
    const cookie = `sp_agent_token=${token}; sp_preview_gate=${token}`;
    assert.deepEqual({ api: await enter({ cookie }, previewSite), page: (await page('/', { cookie })).status }, expected, token);
    for (const path of ['/', '/assets/app.js', '/sample-audio/seg_1.mp3']) {
      const { status, text, cookies, cache } = await page(path, { cookie });
      assert.equal(status, expected.page, `${path} with ${token}`);
      if (status === 200) continue;
      assert.match(text, /<h1>Preview link (required|invalid or revoked)<\/h1>/);
      assert.deepEqual([cookies, cache], [CLEARED, 'no-store']);
    }
  }
  assert.equal(await enter({ 'x-preview-token': revoked, cookie: `sp_agent_token=${LINK}` }, previewSite), 401, 'the header counts before the cookie');

  const nobody = { ...previewSite, ALLOWED_EMAILS: '' };
  assert.equal(await enter({ 'x-preview-token': LINK }, nobody), 503);
  assert.equal(await enter({}, nobody), 503);
  assert.equal((await page(`/?preview=${LINK}`, {}, nobody)).status, 200, 'the page alone, without a library');
});

test('a link to one paper opens the page and never the library, also after one to the library', async () => {
  const paperLink = 'p'.repeat(32);
  await saveLink(LINK);
  await saveLink(paperLink, { scope: 'paper', paper: 'gels' });
  const lasting = (name, value) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`;
  assert.deepEqual((await page(`/?preview=${LINK}`)).cookies, [lasting('sp_preview_gate', LINK), lasting('sp_agent_token', LINK)]);
  const opened = await page(`/?preview=${paperLink}`, { cookie: `sp_agent_token=${LINK}` });
  assert.deepEqual([opened.status, opened.text, opened.cookies], [200, 'the app', [lasting('sp_preview_gate', paperLink), CLEARED[0]]]);
  for (const headers of [{ 'x-preview-token': paperLink }, { cookie: `sp_agent_token=${paperLink}` }]) assert.equal(await enter(headers, previewSite), 401);
});

test('signing out of the preview site takes both cookies, and the main site leaves that address to Access', async () => {
  const out = await page('/cdn-cgi/access/logout', { cookie: `sp_agent_token=${LINK}` });
  assert.match(out.text, /<h1>Preview session ended<\/h1>/);
  assert.deepEqual([out.status, out.cookies, out.cache], [200, CLEARED, 'no-store']);
  assert.deepEqual((await page('/cdn-cgi/access/logout', {}, site)).cookies, []);
});

const paperOf = (id, owner) =>
  site.DB.prepare(
    `INSERT INTO papers (id, owner_id, title, source_type, source_ref, status, body_json, created_at, updated_at) VALUES (?, ?, ?, 'pdf', 'x.pdf', 'ready', ?, 1, 1)`
  ).bind(id, owner, `Title of ${id}`, JSON.stringify({ segments: [{ id: 's', kind: 'prose', displayText: `Secret of ${id}`, spokenText: `Secret of ${id}` }] })).run();

test('a link to a paper of somebody else shows nothing of it, whatever way it came into the database', async () => {
  await paperOf('theirs', OTHER);
  await saveLink(LINK, { scope: 'paper', paper: 'theirs' });
  const library = 'b'.repeat(32);
  await saveLink(library);
  const paths = [LINK, library].flatMap((token) => ['/latest', '/papers/theirs', '/papers/theirs/original', '/papers/theirs/assets', '/papers/theirs/assets/page_1'].map((path) => `/preview-api/${token}${path}`));
  for (const path of [...paths, `/preview-api/${LINK}/papers`]) {
    const { status, text } = await page(path, {}, site);
    assert.equal(status, 404, path);
    assert.doesNotMatch(text, /theirs/);
  }

  await saveLink('o'.repeat(32), { owner: OTHER, scope: 'paper', paper: 'theirs' });
  for (const path of ['/papers', '/latest', '/papers/theirs']) assert.match((await page(`/preview-api/${'o'.repeat(32)}${path}`, {}, site)).text, /Secret of theirs/, path);
});
