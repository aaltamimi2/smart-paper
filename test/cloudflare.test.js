// End-to-end tests for the Cloudflare Pages Worker, Access RS256 JWT verification,
// D1 SQLite schema + queries (executed against real SQLite via node:sqlite), KV blob storage,
// owner isolation, and revocable read-only preview links.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { before, test } from 'node:test';
import { clearJwksCache, verifyAccessRequest } from '../cloudflare/auth.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { githubOnGit } from './support/githubOnGit.js';

const SCHEMA_SQL = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const TEAM_DOMAIN = 'wispy-cloud-1792.cloudflareaccess.com';
const AUD_TAG = 'test-access-aud-123456';
const OWNER_A = 'altamimialim1@gmail.com';
const OWNER_B = 'aaltamimi2@wisc.edu';
const TINY_JPEG_BYTES = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

/** Wraps Node's built-in SQLite with Cloudflare D1's prepare/bind/first/all/run/batch API. */
function createTestD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);

  function wrapStatement(sql, bound = []) {
    return {
      bind(...args) {
        return wrapStatement(sql, args);
      },
      async first() {
        const row = sqlite.prepare(sql).get(...bound);
        return row ?? null;
      },
      async all() {
        const results = sqlite.prepare(sql).all(...bound);
        return { results };
      },
      async run() {
        // Rows too, since a batch can read
        if (/^SELECT/.test(sql)) return this.all();
        const info = sqlite.prepare(sql).run(...bound);
        return { success: true, meta: { changes: info.changes } };
      },
    };
  }

  return {
    prepare(sql) {
      return wrapStatement(sql);
    },
    async batch(statements) {
      const results = [];
      for (const stmt of statements) results.push(await stmt.run());
      return results;
    },
  };
}

/** In-memory Cloudflare Workers KV mock supporting text + ArrayBuffer values. */
function createTestKv() {
  const map = new Map();
  let getCount = 0;
  return {
    get stats() {
      return { size: map.size, getCount };
    },
    resetCounts() {
      getCount = 0;
    },
    async put(key, value) {
      if (value instanceof Uint8Array) {
        map.set(key, value.slice());
      } else if (value instanceof ArrayBuffer) {
        map.set(key, new Uint8Array(value).slice());
      } else {
        map.set(key, String(value));
      }
    },
    async get(key, type = 'text') {
      getCount += 1;
      if (!map.has(key)) return null;
      const val = map.get(key);
      if (type === 'arrayBuffer') {
        if (val instanceof Uint8Array) {
          return val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength);
        }
        return new TextEncoder().encode(String(val)).buffer;
      }
      return val instanceof Uint8Array ? new TextDecoder().decode(val) : String(val);
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

let privateKey;
let publicJwk;
const KID = 'test-key-1';

before(() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  privateKey = pair.privateKey;
  publicJwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
});

function signAccessJwt(claims, options = {}) {
  const header = { alg: options.alg || 'RS256', kid: options.kid ?? KID, typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `https://${TEAM_DOMAIN}`,
    aud: [AUD_TAG],
    iat: now - 10,
    exp: now + 3600,
    email: OWNER_A,
    ...claims,
  };
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signature =
    options.tamperSignature ||
    crypto.sign('RSA-SHA256', Buffer.from(signingInput), options.key ?? privateKey).toString('base64url');
  return `${signingInput}.${signature}`;
}

function makeEnv(overrides = {}) {
  return {
    DB: createTestD1(),
    BLOBS: createTestKv(),
    ALLOWED_EMAILS: `${OWNER_A};${OWNER_B}`,
    CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    CF_ACCESS_AUD: AUD_TAG,
    ASSETS: {
      async fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === '/' || u.pathname === '/index.html') {
          return new Response('<!doctype html><html><body>Smart Paper</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    },
    ...overrides,
  };
}

function mockJwksFetch() {
  return async (url) => {
    assert.equal(url, `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`);
    return Response.json({ keys: [publicJwk] });
  };
}

function makeWorker(options = {}) {
  clearJwksCache();
  return createWorkerHandler({
    verifyAuth: (req, env) => verifyAccessRequest(req, env, { fetchImpl: mockJwksFetch() }),
    ...options,
  });
}

test('Cloudflare Access RS256 JWT verification enforces signatures, claims, and ALLOWED_EMAILS', async () => {
  const worker = makeWorker();
  const env = makeEnv();

  // Public health check works without auth
  const health = await worker(new Request('https://smart-paper.pages.dev/api/health'), env);
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.backend, 'cloudflare');
  assert.equal(healthJson.serverKeys.gemini, false);

  // Missing JWT -> 401
  assert.equal(
    (await worker(new Request('https://smart-paper.pages.dev/api/auth/check'), env)).status,
    401
  );

  // Tampered signature -> 401
  const tampered = signAccessJwt({}, { tamperSignature: 'invalid-signature' });
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper.pages.dev/api/auth/check', {
          headers: { 'Cf-Access-Jwt-Assertion': tampered },
        }),
        env
      )
    ).status,
    401
  );

  // Signed by somebody else, for another team, or not with the kind of signature that Access uses -> 401
  const { privateKey: foreignKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const forged = {
    'a foreign key': signAccessJwt({}, { key: foreignKey }),
    'another issuer': signAccessJwt({ iss: 'https://other.cloudflareaccess.com' }),
    'another algorithm': signAccessJwt({}, { alg: 'HS256' }),
  };
  for (const [what, token] of Object.entries(forged)) {
    const request = new Request('https://smart-paper.pages.dev/api/auth/check', { headers: { 'Cf-Access-Jwt-Assertion': token } });
    assert.equal((await worker(request, env)).status, 401, what);
  }

  // Wrong audience -> 401
  const wrongAud = signAccessJwt({ aud: ['other-app'] });
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper.pages.dev/api/auth/check', {
          headers: { 'Cf-Access-Jwt-Assertion': wrongAud },
        }),
        env
      )
    ).status,
    401
  );

  // Expired JWT -> 401
  const expired = signAccessJwt({ exp: Math.floor(Date.now() / 1000) - 60 });
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper.pages.dev/api/auth/check', {
          headers: { 'Cf-Access-Jwt-Assertion': expired },
        }),
        env
      )
    ).status,
    401
  );

  // Valid signature for stranger email -> 403
  const stranger = signAccessJwt({ email: 'stranger@example.com' });
  const strangerResp = await worker(
    new Request('https://smart-paper.pages.dev/api/auth/check', {
      headers: { 'Cf-Access-Jwt-Assertion': stranger },
    }),
    env
  );
  assert.equal(strangerResp.status, 403);

  // Unconfigured ALLOWED_EMAILS -> 503
  const validJwt = signAccessJwt({ email: 'AltamimiAlim1@gmail.com' });
  const unconfigured = await worker(
    new Request('https://smart-paper.pages.dev/api/auth/check', {
      headers: { 'Cf-Access-Jwt-Assertion': validJwt },
    }),
    makeEnv({ ALLOWED_EMAILS: '' })
  );
  assert.equal(unconfigured.status, 503);

  // Valid header JWT -> 200 with normalized email uid
  const okHeader = await worker(
    new Request('https://smart-paper.pages.dev/api/auth/check', {
      headers: { 'Cf-Access-Jwt-Assertion': validJwt },
    }),
    env
  );
  assert.equal(okHeader.status, 200);
  const okData = await okHeader.json();
  assert.equal(okData.uid, OWNER_A);
  assert.equal(okData.authMode, 'cloudflare');

  // Valid CF_Authorization cookie -> 200
  const okCookie = await worker(
    new Request('https://smart-paper.pages.dev/api/auth/check', {
      headers: { Cookie: `other=1; CF_Authorization=${encodeURIComponent(validJwt)}` },
    }),
    env
  );
  assert.equal(okCookie.status, 200);
});

test('full D1 + KV paper lifecycle, large body spill, binary assets, shelves/queue/topics, isolation, and preview links', async () => {
  const worker = makeWorker();
  const env = makeEnv();
  const jwtA = signAccessJwt({ email: OWNER_A });
  const jwtB = signAccessJwt({ email: OWNER_B });

  const call = (path, { method = 'GET', jwt = jwtA, body, headers = {} } = {}) =>
    worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: {
          ...(jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {}),
          ...(body && typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body,
      }),
      env
    );

  // 1. Save a large paper (>450 KB body so it spills cleanly to KV without dropping anything)
  const largeSegments = Array.from({ length: 120 }, (_, i) => ({
    id: `seg_${i}`,
    index: i,
    chapterId: 'ch_1',
    chapterTitle: 'Introduction',
    type: i === 0 ? 'figure' : 'prose',
    assetKey: i === 0 ? 'fig_1' : undefined,
    pageNumber: 1,
    displayText: `Paragraph ${i}: ${'quantum thermodynamics '.repeat(120)}`,
    spokenText: `Paragraph ${i}: ${'quantum thermodynamics '.repeat(120)}`,
    estimatedDurationMs: 5000,
  }));

  const saveResp = await call('/api/papers', {
    method: 'POST',
    body: JSON.stringify({
      paper: {
        id: 'paper_large_1',
        ownerId: OWNER_A,
        title: 'Large Journal Paper',
        authors: 'A. Researcher',
        venue: 'Physical Review Letters',
        abstract: 'Test abstract.',
        sourceType: 'pdf',
        sourceRef: 'prl.pdf',
        pageCount: 12,
        status: 'ready',
        mathMode: 'professor',
        figureInterludes: false,
        chapters: [{ id: 'ch_1', title: 'Introduction', startSegmentIndex: 0, endSegmentIndex: 119 }],
        symbolRegistry: [],
        pronunciationGlossary: [],
        segments: largeSegments,
        unread: [{ afterSegmentIndex: 0, kind: 'footnote', text: 'Footnote 1 preserved' }],
        estimatedDurationMs: 600_000,
        progressSegmentIndex: 0,
        createdAt: 1000,
        updatedAt: 1000,
      },
    }),
  });
  assert.equal(saveResp.status, 201);
  const { paper: savedPaper } = await saveResp.json();
  assert.equal(savedPaper.segments.length, 120);
  assert.equal(savedPaper.unread.length, 1);

  // 2. Upload binary figure asset directly (zero base64 overhead)
  const putAsset = await call('/api/papers/paper_large_1/assets/fig_1', {
    method: 'PUT',
    headers: {
      'Content-Type': 'image/jpeg',
      'X-Asset-Kind': 'figure',
      'X-Asset-Page': '1',
      'X-Asset-Width': '800',
      'X-Asset-Height': '600',
      'X-Asset-Created': '1000',
    },
    body: TINY_JPEG_BYTES,
  });
  assert.equal(putAsset.status, 201);

  // 3. HEAD cover check uses ZERO KV reads (D1 metadata only)
  env.BLOBS.resetCounts();
  const headAsset = await call('/api/papers/paper_large_1/assets/fig_1', { method: 'HEAD' });
  assert.equal(headAsset.status, 200);
  assert.equal(headAsset.headers.get('content-type'), 'image/jpeg');
  assert.equal(env.BLOBS.stats.getCount, 0);

  // 4. GET asset streams raw JPEG with immutable Cache-Control (1 KV read)
  const getAsset = await call('/api/papers/paper_large_1/assets/fig_1');
  assert.equal(getAsset.status, 200);
  assert.match(getAsset.headers.get('cache-control') || '', /immutable/);
  assert.equal((await getAsset.arrayBuffer()).byteLength, TINY_JPEG_BYTES.byteLength);
  assert.equal(env.BLOBS.stats.getCount, 1);

  // 5. List assets returns fast direct URLs, not giant base64 blobs
  const listAssets = await (await call('/api/papers/paper_large_1/assets')).json();
  assert.equal(listAssets.assets.fig_1.dataUrl, '/api/papers/paper_large_1/assets/fig_1');

  // 6. Update reading metadata (shelf, rating, dates, tags) and clear a field with null
  assert.equal(
    (
      await call('/api/papers/paper_large_1/reading', {
        method: 'PATCH',
        body: JSON.stringify({
          patch: { shelf: 'read', rating: 4.5, startedOn: '2026-12-20', finishedOn: '2026-12-23', tags: ['physics'] },
        }),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await call('/api/papers/paper_large_1/reading', {
        method: 'PATCH',
        body: JSON.stringify({ patch: { rating: null } }),
      })
    ).status,
    200
  );
  const { papers: afterReading } = await (await call('/api/papers')).json();
  assert.equal(afterReading[0].shelf, 'read');
  assert.equal('rating' in afterReading[0], false);
  assert.deepEqual(afterReading[0].tags, ['physics']);

  // The library list has everything but the texts, without a KV read, and names the text a device should have
  env.BLOBS.resetCounts();
  const [summary] = (await (await call('/api/papers?fields=summary')).json()).papers;
  assert.equal(env.BLOBS.stats.getCount, 0);
  const { segments, chapters, symbolRegistry, pronunciationGlossary, unread, ...rest } = afterReading[0];
  assert.deepEqual(summary, rest);
  assert.ok(summary.textRev > 0);
  const byId = (await (await call('/api/papers?ids=paper_large_1,paper_unknown')).json()).papers;
  assert.deepEqual(byId, afterReading);
  assert.equal(env.BLOBS.stats.getCount, 1);
  assert.equal((await call(`/api/papers?ids=${Array.from({ length: 21 }, (_, i) => `p${i}`)}`)).status, 400);
  assert.deepEqual((await (await call('/api/papers?ids=paper_large_1', { jwt: jwtB })).json()).papers, []);

  // Saved studio audio is listed with lengths and word times without a KV read, and its sound is fetched one by one
  const wordTimings = [{ word: 'Paragraph', startMs: 0, endMs: 400 }];
  const putAudio = await call('/api/papers/paper_large_1/audio', {
    method: 'PUT',
    body: JSON.stringify({ segmentId: 'seg_1', voiceId: 'v1', modelId: 'm1', audioBase64: 'SGk=', durationMs: 4000, wordTimings }),
  });
  assert.equal(putAudio.status, 201);
  env.BLOBS.resetCounts();
  const { audio } = await (await call('/api/papers/paper_large_1/audio?voiceId=v1')).json();
  assert.equal(audio.seg_1.durationMs, 4000);
  assert.deepEqual(audio.seg_1.wordTimings, wordTimings);
  assert.equal(audio.seg_1.audioBase64, '');
  assert.equal(env.BLOBS.stats.getCount, 0);
  const clipPath = `/api/papers/paper_large_1/audio/${audio.seg_1.id}`;
  assert.deepEqual(await (await call(clipPath)).json(), { audioBase64: 'SGk=' });
  assert.equal((await call(clipPath, { jwt: jwtB })).status, 404);
  assert.equal((await call('/api/papers/paper_large_1/audio/unknown')).status, 404);

  // 7. Reading goals, queue, followed topics (topics returns null before first save)
  assert.equal((await (await call('/api/topics')).json()).topics, null);
  assert.equal(
    (await call('/api/topics', { method: 'PUT', body: JSON.stringify({ topics: ['Martini', 'lipids'] }) })).status,
    200
  );
  assert.deepEqual((await (await call('/api/topics')).json()).topics, ['Martini', 'lipids']);

  assert.equal(
    (await call('/api/queue', { method: 'PUT', body: JSON.stringify({ paperIds: ['paper_large_1'] }) })).status,
    200
  );
  assert.deepEqual((await (await call('/api/queue')).json()).paperIds, ['paper_large_1']);

  assert.equal(
    (await call('/api/reading-goals/2026', { method: 'PUT', body: JSON.stringify({ target: 24 }) })).status,
    200
  );
  assert.deepEqual((await (await call('/api/reading-goals')).json()).goals, { 2026: 24 });

  // 8. Owner B cannot see or mutate Owner A's paper
  assert.deepEqual((await (await call('/api/papers', { jwt: jwtB })).json()).papers, []);
  assert.equal(
    (
      await call('/api/papers/paper_large_1/reading', {
        method: 'PATCH',
        jwt: jwtB,
        body: JSON.stringify({ patch: { shelf: 'dropped' } }),
      })
    ).status,
    404
  );
  assert.equal((await call('/api/papers/paper_large_1', { method: 'DELETE', jwt: jwtB })).status, 404);

  // 9. Read-only revocable preview link strips private reading metadata and serves single asset directly
  const createdLink = await (
    await call('/api/preview-links', { method: 'POST', body: JSON.stringify({ scope: 'library' }) })
  ).json();
  const tok = createdLink.link.token;
  const latest = await (await call(`/preview-api/${tok}/latest`, { jwt: null })).json();
  assert.equal(latest.paper.id, 'paper_large_1');
  assert.equal(latest.paper.ownerId, 'preview');
  assert.equal('shelf' in latest.paper, false);
  assert.equal('tags' in latest.paper, false);
  assert.deepEqual(latest.assetKeys, ['fig_1']);
  const sharedAssets = await call(`/preview-api/${tok}/papers/paper_large_1/assets`, { jwt: null });
  assert.deepEqual(Object.keys((await sharedAssets.json()).assets), ['fig_1']);
  assert.equal((await call(`/preview-api/${tok}/papers/paper_unknown/assets`, { jwt: null })).status, 404);

  env.BLOBS.resetCounts();
  assert.equal((await call(`/preview-api/${tok}/papers/paper_large_1/assets/fig_1`, { method: 'HEAD', jwt: null })).status, 200);
  assert.equal(env.BLOBS.stats.getCount, 0);
  assert.equal((await call(`/preview-api/${tok}/papers/paper_large_1/assets/fig_1`, { jwt: null })).status, 200);
  assert.equal(env.BLOBS.stats.getCount, 1);
  assert.equal((await call(`/preview-api/${tok}/papers`, { method: 'POST', jwt: null })).status, 405);

  // 10. Cascade delete removes D1 rows + KV blobs
  const blobsBefore = env.BLOBS.stats.size;
  assert.ok(blobsBefore >= 2);
  assert.equal((await call('/api/papers/paper_large_1', { method: 'DELETE' })).status, 200);
  assert.equal(env.BLOBS.stats.size, 0);
  assert.deepEqual((await (await call('/api/papers')).json()).papers, []);
});

test('dedicated agent preview host grants full live account view + read/write with library token, stays locked without it, and revokes instantly', async () => {
  const worker = makeWorker();
  const sharedDb = createTestD1();
  const sharedKv = createTestKv();
  const primaryEnv = makeEnv({
    DB: sharedDb,
    BLOBS: sharedKv,
    PREVIEW_ORIGIN: 'https://smart-paper-preview.pages.dev',
  });
  const previewEnv = makeEnv({
    DB: sharedDb,
    BLOBS: sharedKv,
    AGENT_PREVIEW_HOST: 'true',
    PREVIEW_ORIGIN: 'https://smart-paper-preview.pages.dev',
  });

  const jwtA = signAccessJwt({ email: OWNER_A });

  // Owner creates a paper and a library preview link on the primary site
  const createdPaper = await worker(
    new Request('https://smart-paper.pages.dev/api/papers', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': jwtA, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paper: {
          id: 'paper_live_1',
          ownerId: OWNER_A,
          title: 'Live Account Paper',
          authors: 'Ali',
          venue: 'Nature',
          abstract: 'Abstract',
          sourceType: 'pdf',
          sourceRef: 'live.pdf',
          pageCount: 5,
          status: 'ready',
          mathMode: 'professor',
          figureInterludes: false,
          chapters: [],
          symbolRegistry: [],
          pronunciationGlossary: [],
          segments: [],
          estimatedDurationMs: 60_000,
          progressSegmentIndex: 0,
          shelf: 'reading',
          rating: 5,
          tags: ['favorite'],
          createdAt: 2000,
          updatedAt: 2000,
        },
      }),
    }),
    primaryEnv
  );
  assert.equal(createdPaper.status, 201);

  const linkResp = await worker(
    new Request('https://smart-paper.pages.dev/api/preview-links', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': jwtA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'library' }),
    }),
    primaryEnv
  );
  const { link } = await linkResp.json();
  assert.ok(link.url.startsWith('https://smart-paper-preview.pages.dev/?preview='));

  // 1. Visiting preview host without a token returns 401 lock page (zero SPA assets exposed)
  const noTok = await worker(new Request('https://smart-paper-preview.pages.dev/'), previewEnv);
  assert.equal(noTok.status, 401);
  assert.match(await noTok.text(), /Preview link required/);

  // 2. Visiting preview host with invalid token returns 404 lock page
  const badTok = await worker(
    new Request('https://smart-paper-preview.pages.dev/?preview=bad-token-12345678901234567890'),
    previewEnv
  );
  assert.equal(badTok.status, 404);

  // 3. Visiting preview host with valid library token sets HttpOnly cookies and serves SPA
  const openResp = await worker(
    new Request(`https://smart-paper-preview.pages.dev/?preview=${encodeURIComponent(link.token)}`),
    previewEnv
  );
  assert.equal(openResp.status, 200);
  const setCookies = openResp.headers.getSetCookie();
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  assert.ok(cookieHeader.includes('sp_agent_token='));
  assert.ok(cookieHeader.includes('sp_preview_gate='));

  // 4. Subsequent API requests on preview host authenticate as full owner account (including shelves/tags + writes!)
  const authCheck = await worker(
    new Request('https://smart-paper-preview.pages.dev/api/auth/check', {
      headers: { Cookie: cookieHeader },
    }),
    previewEnv
  );
  assert.equal(authCheck.status, 200);
  const authJson = await authCheck.json();
  assert.equal(authJson.uid, OWNER_A);
  assert.equal(authJson.authMode, 'agent-preview');

  const papersResp = await worker(
    new Request('https://smart-paper-preview.pages.dev/api/papers', {
      headers: { Cookie: cookieHeader },
    }),
    previewEnv
  );
  const { papers } = await papersResp.json();
  assert.equal(papers.length, 1);
  assert.equal(papers[0].shelf, 'reading');
  assert.equal(papers[0].rating, 5);
  assert.deepEqual(papers[0].tags, ['favorite']);

  // Agent can write (update topics, queue, shelves)
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper-preview.pages.dev/api/topics', {
          method: 'PUT',
          headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ topics: ['lipid bilayers'] }),
        }),
        previewEnv
      )
    ).status,
    200
  );

  // 5. Agents CANNOT manage preview tokens from preview host (403)
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper-preview.pages.dev/api/preview-links', {
          method: 'POST',
          headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: 'library' }),
        }),
        previewEnv
      )
    ).status,
    403
  );

  // 6. Primary host NEVER accepts agent preview cookies on /api/*
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper.pages.dev/api/papers', {
          headers: { Cookie: cookieHeader },
        }),
        primaryEnv
      )
    ).status,
    401
  );

  // 7. Single-paper share token stays strictly read-only on preview host
  const paperLinkResp = await worker(
    new Request('https://smart-paper.pages.dev/api/preview-links', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': jwtA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'paper', paperId: 'paper_live_1' }),
    }),
    primaryEnv
  );
  const { link: paperLink } = await paperLinkResp.json();
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper-preview.pages.dev/api/papers', {
          headers: { 'X-Preview-Token': paperLink.token },
        }),
        previewEnv
      )
    ).status,
    401
  );

  // 8. Revoking the library token on primary host immediately kills the agent preview session
  assert.equal(
    (
      await worker(
        new Request(`https://smart-paper.pages.dev/api/preview-links/${encodeURIComponent(link.token)}`, {
          method: 'DELETE',
          headers: { 'Cf-Access-Jwt-Assertion': jwtA },
        }),
        primaryEnv
      )
    ).status,
    200
  );
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper-preview.pages.dev/api/papers', {
          headers: { Cookie: cookieHeader },
        }),
        previewEnv
      )
    ).status,
    401
  );
  assert.equal(
    (
      await worker(
        new Request('https://smart-paper-preview.pages.dev/', {
          headers: { Cookie: cookieHeader },
        }),
        previewEnv
      )
    ).status,
    404
  );
});

test('when a paper was opened and published is kept, also in databases from before', async () => {
  const worker = makeWorker();
  const env = makeEnv();
  const jwt = signAccessJwt({ email: OWNER_A });
  const send = (path, method = 'GET', body) =>
    worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: { 'Cf-Access-Jwt-Assertion': jwt, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
      env
    );
  const patch = (fields) => send('/api/papers/p1/reading', 'PATCH', { patch: fields });
  const saved = async () => (await (await send('/api/papers?fields=summary')).json()).papers[0];
  const forgetColumns = async () => {
    for (const column of ['opened_at', 'published_on', 'position_json']) await env.DB.prepare(`ALTER TABLE papers DROP COLUMN ${column}`).run();
  };
  const paper = { id: 'p1', title: 'A paper', sourceType: 'pdf', createdAt: 1, segments: [] };

  await forgetColumns();
  assert.equal((await send('/api/papers', 'POST', { paper })).status, 201);
  assert.equal((await saved()).openedAt, undefined);
  assert.equal((await saved()).publishedOn, undefined);
  await forgetColumns();
  const now = Date.now();
  assert.equal((await patch({ openedAt: now - 1000 })).status, 200);
  assert.equal((await patch({ publishedOn: '2022-05' })).status, 200);

  // Another device was offline, and sends an earlier time late
  await patch({ openedAt: now - 9000 });
  assert.equal((await saved()).openedAt, now - 1000);
  // A clock that is years ahead must not keep a paper on top
  await patch({ openedAt: now + 1e11 });
  assert.ok((await saved()).openedAt < now + 1e6);

  for (const bad of [{ openedAt: 'today' }, { openedAt: null }, { publishedOn: 'May 2022' }, { publishedOn: null }]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  // Saving the paper again without its date doesn't lose it
  await send('/api/papers', 'POST', { paper });
  assert.equal((await saved()).publishedOn, '2022-05');
  await patch({ publishedOn: '' });
  assert.equal((await saved()).publishedOn, '', 'nobody knows, which is not the same as not asked');
});

test('the exact reading place is kept, never goes back in time, and is added to databases that lack it', async () => {
  const worker = makeWorker();
  const env = makeEnv();
  const jwt = signAccessJwt({ email: OWNER_A });
  const call = async (path, method = 'GET', body) => {
    const resp = await worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: { 'Cf-Access-Jwt-Assertion': jwt, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
      env
    );
    assert.ok(resp.ok, `${method} ${path} answered ${resp.status}`);
    return resp.json();
  };
  const place = async () => (await call('/api/papers?fields=summary')).papers[0];
  const paper = { id: 'p1', title: 'A paper', sourceType: 'pdf', createdAt: 1, segments: [] };

  // A database made before the exact place was kept
  await env.DB.prepare('ALTER TABLE papers DROP COLUMN position_json').run();
  assert.deepEqual((await call('/api/papers?fields=summary')).papers, []);
  await env.DB.prepare('ALTER TABLE papers DROP COLUMN position_json').run();
  await call('/api/papers', 'POST', { paper });
  assert.equal((await place()).position, undefined);

  const now = Date.now();
  const first = { segmentIndex: 4, word: 17, at: now - 5000, page: { block: 'seg_9', offset: 0.4 } };
  await Promise.all([
    call('/api/papers/p1/progress', 'PATCH', { position: first }),
    call('/api/papers/p1/progress', 'PATCH', { position: first }),
  ]);
  assert.deepEqual((await place()).position, first);
  assert.equal((await place()).progressSegmentIndex, 4);

  // A device that was offline sends its older place late
  const late = await call('/api/papers/p1/progress', 'PATCH', { position: { segmentIndex: 1, word: 2, at: now - 9000 } });
  assert.deepEqual(late, { kept: false, at: now - 9000, before: first });
  assert.deepEqual((await place()).position, first);

  // A place says what it took the place of, and keeps the way back
  const leftAt = { segmentIndex: 4, word: 17, elsewhere: true };
  const next = { segmentIndex: 5, word: 0, at: now - 4000, leftAt };
  assert.deepEqual(await call('/api/papers/p1/progress', 'PATCH', { position: next }), { kept: true, at: now - 4000, before: first });
  assert.deepEqual(await call('/api/papers/p1/progress'), { position: next });

  // A page opened before the update sends only the passage
  await call('/api/papers/p1/progress', 'PATCH', { progressSegmentIndex: 6 });
  assert.equal((await place()).position.segmentIndex, 6);

  // Saving the paper again leaves the place alone, and a clock set years ahead doesn't block later places
  await call('/api/papers', 'POST', { paper: { ...paper, progressSegmentIndex: 0 } });
  assert.equal((await place()).progressSegmentIndex, 6);
  await call('/api/papers/p1/progress', 'PATCH', { position: { segmentIndex: 7, word: 1, at: now * 2 } });
  const { position } = await place();
  assert.ok(position.segmentIndex === 7 && position.at <= Date.now() + 60_000);
});

test('projects gather papers with their notes and questions, and answers across them cite their sources', async (t) => {
  const worker = makeWorker();
  const env = makeEnv();
  const as = (email) => async (path, method = 'GET', body, headers = {}) => {
    const resp = await worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email }), 'Content-Type': 'application/json', ...headers },
        body: body && JSON.stringify(body),
      }),
      env
    );
    return { status: resp.status, ...(await resp.json()) };
  };
  const mine = as(OWNER_A);
  const other = as(OWNER_B);
  const prose = (index, chapterTitle, text) => ({ id: `s${index}`, index, type: 'prose', chapterTitle, displayText: text, spokenText: text });
  const paper = (id, title, segments) => ({ id, title, sourceType: 'pdf', createdAt: 1, segments });
  await mine('/api/papers', 'POST', {
    paper: paper('p1', 'Coarse-grained lipids', [
      prose(0, 'Methods', 'We simulate lipid bilayers with the Martini force field.'),
      prose(1, 'Results', 'The bilayers stay stable for ten microseconds.'),
    ]),
  });
  await mine('/api/papers', 'POST', { paper: paper('p2', 'Atomistic proteins', [prose(0, 'Methods', 'All atoms are kept.')]) });

  // A note made before the paper joins the project comes along
  const place = { from: [0, 2], to: [0, 5] };
  const saved = await mine('/api/papers/p1/notes/n1', 'PUT', { quote: 'lipid bilayers', note: 'Which lipids?', place });
  assert.deepEqual(saved.note.place, place);
  assert.equal((await mine('/api/projects', 'POST', { id: 'proj', name: '  My   thesis ' })).project.name, 'My thesis');
  await mine('/api/projects/proj/papers/p1', 'PUT');
  await mine('/api/projects/proj/papers/p2', 'PUT');
  await mine('/api/projects/proj/papers/p2', 'PUT');
  assert.deepEqual((await mine('/api/projects')).projects[0].paperIds.toSorted(), ['p1', 'p2']);

  // Changing a note keeps what it is about
  await mine('/api/papers/p1/notes/n1', 'PUT', { quote: 'else', note: 'DPPC?', place: { block: 'x' } });
  const [note] = (await mine('/api/papers/p1/notebook')).notes;
  assert.deepEqual([note.quote, note.note, note.place], ['lipid bilayers', 'DPPC?', place]);
  assert.equal((await mine('/api/papers/p1/notes/n2', 'PUT', { quote: ' ', note: '' })).status, 400);

  // A note keeps how it was made, also when its words are changed later, and nothing it shouldn't have
  const spoken = { via: 'call', by: 'ai', callId: 'call-1', said: 'uh, check that', sources: [{ title: 'Souza 2021' }] };
  const heard = await mine('/api/papers/p1/notes/n3', 'PUT', { quote: 'q', note: 'Checked.', place, ...spoken, ownerId: 'x' });
  const { id, paperId, createdAt, updatedAt, ...kept } = heard.note;
  assert.deepEqual(kept, { quote: 'q', note: 'Checked.', place, ...spoken });
  const reworded = await mine('/api/papers/p1/notes/n3', 'PUT', { quote: 'q', note: 'Checked twice.', place });
  assert.deepEqual([reworded.note.note, reworded.note.via, reworded.note.sources], ['Checked twice.', 'call', spoken.sources]);
  assert.ok(!('via' in note));
  await mine('/api/papers/p1/notes/n3', 'DELETE');

  // No key, no question
  assert.equal((await mine('/api/projects/proj/ask', 'POST', { question: 'Which force field?' })).status, 400);

  const sent = [];
  let reply = 'It costs $E$.';
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return Response.json({ choices: [{ message: { content: reply } }] }, { status });
  });
  const key = { 'x-openrouter-key': 'test-key' };
  const asked = await mine(
    '/api/ask',
    'POST',
    { question: 'Why Martini?', paperId: 'p1', segmentIndex: 0, paperTitle: 'Coarse-grained lipids', currentSegment: prose(0, 'Methods', 'We simulate.') },
    key
  );
  assert.equal(asked.exchange.placeLabel, 'Methods');
  assert.equal(asked.exchange.quote, 'We simulate.');
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(sent[0].headers.Authorization, 'Bearer test-key');
  assert.equal(asked.exchange.model, sent[0].body.model);
  // The rest of the paper goes along, not only what is around the open passage
  assert.match(sent[0].body.messages[0].content, /\(Results\) The bilayers stay stable for ten microseconds/);
  assert.match(sent[0].body.messages[0].content, /on the passage they are at\) highlighted "lipid bilayers" and wrote "DPPC\?"/);

  reply = 'The lipid paper uses Martini [S1, S3], unlike Figure S2.';
  const { exchange } = await mine('/api/projects/proj/ask', 'POST', { question: 'Which force field?' }, key);
  const [instructions] = sent[1].body.messages;
  for (const part of ['Martini force field', 'All atoms are kept', 'DPPC?', 'Why Martini?']) assert.ok(instructions.content.includes(part), part);
  assert.deepEqual(exchange.sources.map((s) => s.key), ['S1', 'S3']);
  assert.ok(exchange.sources.every((s) => s.paperId && s.title && s.quote));

  // A refused question is not kept, and the reason is told without the key
  status = 401;
  const refused = await mine('/api/projects/proj/ask', 'POST', { question: 'Again?' }, key);
  assert.equal(refused.status, 502);
  assert.match(refused.error, /OpenRouter did not accept your key/);

  const notebook = await mine('/api/projects/proj/notebook');
  assert.deepEqual([notebook.notes.length, notebook.paperExchanges.length, notebook.exchanges.length], [1, 1, 1]);

  // Nobody else gets to any of it
  assert.deepEqual((await other('/api/projects')).projects, []);
  for (const [path, method, body] of [
    ['/api/projects/proj/notebook'],
    ['/api/projects/proj', 'PATCH', { name: 'Taken' }],
    ['/api/projects/proj', 'DELETE'],
    ['/api/projects/proj/ask', 'POST', { question: 'What?' }],
    ['/api/projects/proj/papers/p1', 'DELETE'],
    ['/api/papers/p1/notebook'],
    ['/api/papers/p1/notes/n1', 'PUT', { note: 'Mine now' }],
  ]) {
    const { status: answered } = await other(path, method, body, key);
    assert.ok(answered === 403 || answered === 404, `${method ?? 'GET'} ${path} answered ${answered}`);
  }
  await other(`/api/exchanges/${exchange.id}`, 'DELETE');
  await other('/api/papers/p1/notes/n1', 'DELETE');
  assert.equal((await mine('/api/projects/proj/notebook')).exchanges.length, 1);
  assert.equal((await mine('/api/papers/p1/notebook')).notes.length, 1);

  // Every change to a paper shows in the project's time
  await env.DB.prepare('UPDATE projects SET updated_at = 5').run();
  await mine(`/api/exchanges/${asked.exchange.id}`, 'DELETE');
  assert.ok((await mine('/api/projects')).projects[0].updatedAt > 5);

  // A deleted paper takes its notes along, and a deleted project leaves its papers
  await mine('/api/papers/p1', 'DELETE');
  const left = await mine('/api/projects/proj/notebook');
  assert.deepEqual([left.paperIds, left.notes], [['p2'], []]);
  await mine('/api/projects/proj', 'DELETE');
  assert.deepEqual((await mine('/api/projects')).projects, []);
  assert.equal((await mine('/api/papers?fields=summary')).papers.length, 1);
  assert.equal(Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM exchanges').first()).n), 0);
});

test('an AI lab reads a paper once, answers what is new, takes one turn at a time, and leaves with the paper', async (t) => {
  const worker = makeWorker();
  const env = makeEnv();
  const as = (email) => async (path, method = 'GET', body, headers = { 'x-openrouter-key': 'test-key' }) => {
    const resp = await worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email }), 'Content-Type': 'application/json', ...headers },
        body: body && JSON.stringify(body),
      }),
      env
    );
    return { status: resp.status, ...(await resp.json()) };
  };
  const mine = as(OWNER_A);
  const other = as(OWNER_B);
  const prose = (index, text) => ({ id: `s${index}`, index, type: 'prose', chapterTitle: 'Methods', displayText: text, spokenText: text });
  const segments = [prose(0, 'We simulate lipid bilayers with the Martini force field.'), prose(1, 'The bilayers stay stable for ten microseconds.')];
  await mine('/api/papers', 'POST', { paper: { id: 'p1', title: 'Lipids', sourceType: 'pdf', createdAt: 1, segments } });
  const turn = (lab, labs = ['vanlehn', 'dft'], who = mine, headers) => who(`/api/papers/p1/labs/${lab}`, 'POST', { labs, seen: 0 }, headers);

  const sent = [];
  let reply;
  let letGo = Promise.resolve();
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent.push(JSON.parse(init.body));
    await letGo;
    return Response.json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] });
  });

  assert.equal((await turn('nobody')).status, 404);
  assert.equal((await turn('dft', undefined, mine, {})).status, 400, 'no key, no turn');
  assert.equal((await turn('dft', undefined, other)).status, 404, 'only the owner can spend on it');
  assert.equal(sent.length, 0);

  // What can't be read costs one turn and leaves nothing behind
  reply = 'I would rather chat.';
  assert.equal((await turn('dft')).status, 502);
  assert.deepEqual((await mine('/api/papers/p1/notebook')).labs.filter((l) => l.readAt), []);

  reply = { notes: [{ passage: 0, quote: 'the Martini force field', note: 'Where is the polarization?' }, { passage: 99, quote: 'nowhere', note: 'Lost.' }] };
  let release;
  letGo = new Promise((resolve) => (release = resolve));
  const first = turn('dft');
  while (sent.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await turn('dft')).status, 409, 'a second tab waits');
  release();
  const read = await first;
  assert.deepEqual(read.notes.map((n) => [n.lab, n.by, n.quote, n.note]), [['dft', 'ai', 'the Martini force field.', 'Where is the polarization?']]);
  assert.ok(read.state.readAt > 0);

  // The other lab sees that note, and its answer stands under it
  reply = { notes: [{ passage: 1, quote: 'stay stable for ten microseconds', note: 'Too short.' }] };
  await turn('vanlehn');
  reply = { answers: [{ thread: 1, text: 'Martini has a polarizable water model.' }, { thread: 1, text: 'Twice.' }, { thread: 9, text: 'Nowhere.' }] };
  const [root] = read.notes;
  const answered = await turn('vanlehn');
  assert.deepEqual(answered.notes.map((n) => [n.lab, n.replyTo, n.note]), [['vanlehn', root.id, 'Martini has a polarizable water model.']]);
  assert.match(sent.at(-1).messages[1].content, /DFT lab: Where is the polarization\?/);
  assert.ok(!sent.at(-1).messages[1].content.includes('Too short'), 'its own note is no news to it');

  // Nothing new, so nothing is asked
  const before = sent.length;
  assert.deepEqual((await turn('vanlehn')).notes, []);
  assert.equal(sent.length, before);

  const notebook = await mine('/api/papers/p1/notebook');
  assert.deepEqual([notebook.notes.length, notebook.labs.length], [3, 2]);
  assert.equal((await other('/api/papers/p1/notebook')).status, 404);

  // A note takes its answers along, and the paper takes everything
  await mine(`/api/papers/p1/notes/${root.id}`, 'DELETE');
  assert.deepEqual((await mine('/api/papers/p1/notebook')).notes.map((n) => n.note), ['Too short.']);
  await mine('/api/papers/p1', 'DELETE');
  assert.equal(Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM paper_labs').first()).n), 0);
});

test('files of the app are kept by the browser, and a missing one is never answered with the home page', async () => {
  const worker = makeWorker();
  // Like Pages, which answers with index.html for any address it doesn't know
  const env = makeEnv({
    ASSETS: {
      async fetch(req) {
        const isScript = new URL(req.url).pathname === '/assets/index-abc123.js';
        const headers = { 'Content-Type': isScript ? 'application/javascript' : 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate' };
        if (isScript && req.headers.get('If-None-Match') === '"v1"') return new Response(null, { status: 304, headers });
        return new Response(isScript ? 'run()' : '<!doctype html>', { headers });
      },
    },
  });
  const get = (path, headers) => worker(new Request(`https://smart-paper.pages.dev${path}`, { headers }), env);

  const script = await get('/assets/index-abc123.js');
  assert.equal(script.status, 200);
  assert.equal(await script.text(), 'run()');
  assert.equal(script.headers.get('Cache-Control'), 'private, max-age=31536000, immutable');
  assert.equal((await get('/assets/index-abc123.js', { 'If-None-Match': '"v1"' })).status, 304);

  const gone = await get('/assets/index-old456.js');
  assert.equal(gone.status, 404);
  assert.equal(gone.headers.get('Cache-Control'), 'no-store');

  assert.doesNotMatch((await get('/')).headers.get('Cache-Control'), /immutable/);
});

test('notes go to a folder per project by themselves, and a deleted project is taken out', async () => {
  const REPO = 'me/library';
  const hub = githubOnGit({ [REPO]: { isPrivate: false, files: { 'README.md': 'Code' } } });
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(new URL(url).hostname, 'api.github.com');
    return hub.handle(init.method ?? 'GET', String(url), init.headers.Authorization, init.body);
  };
  try {
    let clock = realNow();
    Date.now = () => clock;
    const worker = makeWorker({ notesWait: 0 });
    const env = makeEnv({ PREVIEW_ORIGIN: 'https://preview.example' });
    const settings = { NOTES_REPO: REPO, NOTES_FOLDER: 'projects', NOTES_PUBLIC: 'true', GITHUB_NOTES_TOKEN: 'good-token' };
    const call = async (path, method = 'GET', body, email = OWNER_A) => {
      const jobs = [];
      const isRaw = body instanceof Uint8Array;
      const resp = await worker(
        new Request(`https://smart-paper.pages.dev${path}`, {
          method,
          headers: { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email }), 'Content-Type': isRaw ? 'application/pdf' : 'application/json' },
          body: isRaw ? body : body && JSON.stringify(body),
        }),
        env,
        { waitUntil: (job) => jobs.push(job) }
      );
      const data = await resp.json();
      await Promise.all(jobs);
      return { status: resp.status, data };
    };
    /** A while later the app asks for anything, which sends what is behind */
    const later = async (minutes = 2) => {
      clock += minutes * 60_000;
      await call('/api/papers?fields=summary');
    };
    const commits = () => Number(hub.git(REPO, ['rev-list', '--count', 'main']));

    const paper = { id: 'p1', title: 'A paper', sourceType: 'pdf', sourceRef: 'a.pdf', createdAt: 1, segments: [] };
    await call('/api/papers', 'POST', { paper });
    await call('/api/projects', 'POST', { id: 'a', name: 'MD tools' });
    await call(`/api/projects/a/papers/${paper.id}`, 'PUT');
    const note = { quote: 'Attention', note: 'Mail me at me@example.org', place: { from: [0, 0], to: [0, 1] } };
    assert.equal((await call(`/api/papers/${paper.id}/notes/n1`, 'PUT', note)).status, 200);

    await later();
    assert.equal(hub.calls.length, 0, 'nothing is sent without access');
    assert.deepEqual((await call('/api/git-folders')).data, { folders: [] });

    Object.assign(env, settings);
    await later();
    const files = hub.read(REPO);
    assert.equal(files['README.md'], 'Code');
    const index = JSON.parse(files['projects/md-tools/index.json']);
    assert.equal(index.marks[0].note, 'Mail me at [email address removed]');
    assert.equal(index.site, 'https://preview.example');
    assert.equal(hub.git(REPO, ['log', '-1', '--format=%s', 'main']), 'Update reading notes from Smart Paper [skip ci]');
    const [folder] = (await call('/api/git-folders')).data.folders;
    assert.deepEqual({ ...folder, syncedAt: 0 }, {
      projectId: 'a', repo: REPO, path: 'projects/md-tools', url: `https://github.com/${REPO}/tree/HEAD/projects/md-tools`, syncedAt: 0, isPublic: true,
    });
    assert.ok(!JSON.stringify(folder).includes('good-token'));
    assert.deepEqual((await call('/api/git-folders', 'GET', undefined, OWNER_B)).data.folders, []);

    const asked = hub.calls.length;
    await later();
    assert.equal(hub.calls.length, asked, 'nothing new asks GitHub nothing');

    // A renamed project stays where agents look for it, and another of its old name gets its own folder
    await call('/api/projects/a', 'PATCH', { name: 'Lipids' });
    await call('/api/projects', 'POST', { id: 'b', name: 'MD tools' }, OWNER_B);
    await later();
    assert.match(hub.read(REPO)['projects/md-tools/README.md'], /^# Reading notes: Lipids/);
    assert.ok(hub.read(REPO)['projects/md-tools-2/README.md']);

    // The uploaded file, for whoever has the library link
    const pdf = new TextEncoder().encode('%PDF-1.7 mine');
    assert.equal((await call(`/api/papers/${paper.id}/original`, 'PUT', pdf, OWNER_B)).status, 404);
    assert.equal((await call(`/api/papers/${paper.id}/original`, 'PUT', pdf)).status, 200);
    const { token } = (await call('/api/preview-links', 'POST', { scope: 'library' })).data.link;
    const original = (key) => worker(new Request(`https://smart-paper-preview.pages.dev/preview-api/${key}/papers/${paper.id}/original`), env);
    const download = await original(token);
    assert.equal(await download.text(), '%PDF-1.7 mine');
    assert.equal(download.headers.get('content-disposition'), 'attachment; filename="a-paper.pdf"');
    const listed = await worker(new Request(`https://smart-paper-preview.pages.dev/preview-api/${token}/papers`), env);
    assert.deepEqual((await listed.json()).papers.map((p) => p.sourceRef), ['a-paper.pdf'], 'agents see what the paper is, not a.pdf');
    assert.ok(!JSON.stringify(hub.read(REPO)).includes('a.pdf'), 'nor in the notes folder');
    assert.notEqual((await original('x'.repeat(token.length))).status, 200);

    // What fails is shown, and tried again later
    hub.hooks.protected = true;
    await call('/api/projects/a', 'PATCH', { name: 'Lipids 2' });
    await later();
    assert.match((await call('/api/git-folders')).data.folders[0].error, /only takes pull requests/);
    hub.hooks.protected = false;
    const before = commits();
    await later(2);
    assert.equal(commits(), before);
    await later(11);
    assert.match(hub.read(REPO)['projects/md-tools/README.md'], /^# Reading notes: Lipids 2/);
    assert.equal((await call('/api/git-folders')).data.folders[0].error, undefined);

    // A setting that says private refuses a repository that isn't
    env.NOTES_PUBLIC = 'false';
    await later(11);
    assert.match((await call('/api/git-folders')).data.folders[0].error, /is public/);
    env.NOTES_PUBLIC = 'true';

    hub.commitFiles(REPO, { 'projects/md-tools/checks.md': '- `n1` confirmed' });
    await call('/api/projects/a', 'DELETE');
    await later(11);
    const left = Object.keys(hub.read(REPO)).filter((f) => f.startsWith('projects/md-tools/'));
    assert.deepEqual(left, ['projects/md-tools/checks.md']);
    assert.deepEqual((await call('/api/git-folders')).data.folders, []);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    hub.remove();
  }
});

test('the tables of a paper that was saved without them are added, and nothing else changes', async () => {
  const worker = makeWorker();
  const env = makeEnv();
  const as = (email) => async (path, method = 'GET', body) => {
    const resp = await worker(
      new Request(`https://smart-paper.pages.dev${path}`, {
        method,
        headers: { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email }), 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
      env
    );
    return { status: resp.status, ...(await resp.json()) };
  };
  const mine = as(OWNER_A);
  const segments = [
    { id: 's0', index: 0, type: 'prose', displayText: 'x'.repeat(5000) },
    { id: 's1', index: 1, type: 'table', displayText: 'Table 1: Areas.', figureLabel: 'Table 1' },
    { id: 's2', index: 2, type: 'table', displayText: 'Table 2: Volumes.', figureLabel: 'Table 2' },
  ];
  await mine('/api/papers', 'POST', { paper: { id: 'p1', title: 'A paper', sourceType: 'arxiv', createdAt: 1, segments } });
  const before = (await mine('/api/papers?fields=summary')).papers[0];
  const table = { rows: [['Lipid', 'Area'], ['POPC', '64.3']], headers: [0], rowBands: [[0, 0.5], [0.5, 1]] };
  const tables = [{ id: 's1', table }, { id: 's2', table: null }, { id: 's0', table }];
  assert.equal((await as(OWNER_B)('/api/papers/p1/tables', 'PATCH', { tables })).status, 404);

  const { textRev } = await mine('/api/papers/p1/tables', 'PATCH', { tables });
  const [paper] = (await mine('/api/papers')).papers;
  assert.equal(paper.textRev, textRev);
  assert.deepEqual(paper.segments, [segments[0], { ...segments[1], table }, { ...segments[2], table: null }]);
  assert.deepEqual({ ...(await mine('/api/papers?fields=summary')).papers[0], textRev: 0 }, { ...before, textRev: 0 });
});

test('a large arXiv paper is passed on, and one too large for a phone is refused with a way out', async (t) => {
  const worker = makeWorker();
  let megabytes = 37;
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('%PDF-', { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(megabytes * 1024 * 1024) } })
  );
  const ask = () =>
    worker(
      new Request('https://smart-paper.pages.dev/api/fetch-arxiv', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email: OWNER_A }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: '2501.10000' }),
      }),
      makeEnv()
    );
  assert.equal(await (await ask()).text(), '%PDF-');
  megabytes = 120;
  const refused = await ask();
  assert.equal(refused.status, 413);
  assert.match((await refused.json()).error, /add that file/);
});

test("title, authors and date come from arXiv's own page about the paper", async (t) => {
  const worker = makeWorker();
  const asked = [];
  let page = `<meta name="citation_title" content="Drops &amp; glass:
  a study"/><meta name="citation_author" content="Müller, Zoé" /><meta name="citation_author" content="Sample, Bo, Jr."/><meta name="citation_author" content="The Glass Group"/><meta name="citation_date" content="2025/01/17" />`;
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(String(url));
    return new Response(page, { headers: { 'Content-Type': 'text/html' } });
  });
  const ask = (id, headers = { 'Cf-Access-Jwt-Assertion': signAccessJwt({ email: OWNER_A }) }) =>
    worker(new Request(`https://smart-paper.pages.dev/api/arxiv-listing?id=${encodeURIComponent(id)}`, { headers }), makeEnv());
  assert.deepEqual(await (await ask('2501.10000v2')).json(), { title: 'Drops & glass: a study', authors: ['Zoé Müller', 'Bo Sample Jr.', 'The Glass Group'], publishedOn: '2025-01-17' });
  assert.deepEqual(asked, ['https://arxiv.org/abs/2501.10000v2']);
  assert.equal((await ask('../evil')).status, 400);
  assert.ok((await ask('2501.10000', {})).status >= 400, 'only for people who are signed in');
  assert.equal(asked.length, 1);
  page = '<p>Nothing here</p>';
  assert.equal((await ask('2501.10001')).status, 404);
});
