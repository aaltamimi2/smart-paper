import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { after, before, test } from 'node:test';
import {
  registerOwnerPreviewManagementRoutes,
  registerPublicPreviewRoutes,
} from '../server/previewRoutes.js';

// Tiny valid 1x1 JPEG base64 payload for image endpoint verification
const TINY_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function createMemoryPreviewStore() {
  const tokens = new Map();
  const papers = new Map([
    [
      'paper_old',
      {
        id: 'paper_old',
        ownerId: 'owner-1',
        shelf: 'read',
        rating: 4.5,
        startedOn: '2026-12-19',
        finishedOn: '2026-12-22',
        tags: ['private tag'],
        title: 'Older Paper',
        authors: 'Author A',
        updatedAt: 1000,
        createdAt: 1000,
        segments: [{ id: 'seg_0', type: 'prose', displayText: 'Old body', spokenText: 'Old body' }],
      },
    ],
    [
      'paper_newest',
      {
        id: 'paper_newest',
        ownerId: 'owner-1',
        title: 'Newest Journal Upload',
        authors: 'Author B',
        updatedAt: 5000,
        createdAt: 5000,
        segments: [
          {
            id: 'seg_0',
            type: 'prose',
            displayText: 'Journal body',
            spokenText: 'Journal body',
            pageAssetKey: 'page_1',
          },
        ],
      },
    ],
    [
      'paper_other_user',
      {
        id: 'paper_other_user',
        ownerId: 'owner-2',
        title: 'Someone Else Paper',
        authors: 'Author C',
        updatedAt: 9000,
        createdAt: 9000,
        segments: [],
      },
    ],
  ]);

  const assets = {
    'owner-1:paper_newest': {
      page_1: {
        ownerId: 'owner-1',
        paperId: 'paper_newest',
        assetKey: 'page_1',
        kind: 'page',
        pageNumber: 1,
        dataUrl: TINY_JPEG_DATA_URL,
        width: 800,
        height: 1100,
        createdAt: 5000,
      },
    },
    'owner-2:paper_other_user': {
      page_1: {
        ownerId: 'owner-2',
        paperId: 'paper_other_user',
        assetKey: 'page_1',
        kind: 'page',
        pageNumber: 1,
        dataUrl: TINY_JPEG_DATA_URL,
        width: 800,
        height: 1100,
        createdAt: 9000,
      },
    },
  };

  return {
    async listTokensForOwner(ownerId) {
      return [...tokens.values()]
        .filter((t) => t.ownerId === ownerId && t.active !== false)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async getToken(token) {
      const rec = tokens.get(token);
      return rec && rec.active !== false ? rec : null;
    },
    async saveToken(rec) {
      tokens.set(rec.token, { ...rec });
    },
    async deleteToken(token) {
      tokens.delete(token);
    },
    async listPapersForOwner(ownerId) {
      return [...papers.values()]
        .filter((p) => p.ownerId === ownerId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async getPaper(paperId) {
      return papers.get(paperId) || null;
    },
    async getAsset(paperId, assetKey) {
      return assets[`owner-1:${paperId}`]?.[assetKey] || assets[`owner-2:${paperId}`]?.[assetKey] || null;
    },
    async listAssets(paperId, assetKeys) {
      const all = assets[`owner-1:${paperId}`] || {};
      return Object.fromEntries(Object.entries(all).filter(([key]) => assetKeys.includes(key)));
    },
  };
}

let server;
let baseUrl;

before(async () => {
  const app = express();
  const store = createMemoryPreviewStore();
  const noopLimiter = (_req, _res, next) => next();

  registerPublicPreviewRoutes(app, store, noopLimiter);

  app.use('/api', (req, res, next) => {
    const uid = req.headers['x-test-uid'];
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { uid: String(uid) };
    return next();
  });
  app.use(express.json());
  registerOwnerPreviewManagementRoutes(app, store, noopLimiter);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
});

test('library preview link serves latest uploads read-only without leaking ownerId', async () => {
  // Anonymous cannot create links
  const anon = await fetch(`${baseUrl}/api/preview-links`, { method: 'POST' });
  assert.equal(anon.status, 401);

  // Owner creates library link
  const created = await fetch(`${baseUrl}/api/preview-links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-uid': 'owner-1' },
    body: JSON.stringify({ scope: 'library' }),
  });
  assert.equal(created.status, 201);
  const { link } = await created.json();
  assert.equal(link.scope, 'library');
  assert.ok(link.url.includes(`?preview=${link.token}`));

  // Preview API lists owner-1 papers newest-first, never owner-2
  const listResp = await fetch(`${baseUrl}/preview-api/${link.token}/papers`);
  assert.equal(listResp.status, 200);
  const listData = await listResp.json();
  assert.deepEqual(
    listData.papers.map((p) => p.id),
    ['paper_newest', 'paper_old']
  );
  assert.equal(listData.papers[0].ownerId, 'preview');
  for (const personal of ['shelf', 'rating', 'startedOn', 'finishedOn', 'tags']) {
    assert.ok(listData.papers.every((p) => !(personal in p)), `${personal} must stay private`);
  }

  // Latest shortcut returns newest upload + asset URLs
  const latestResp = await fetch(`${baseUrl}/preview-api/${link.token}/latest`);
  assert.equal(latestResp.status, 200);
  const latest = await latestResp.json();
  assert.equal(latest.paper.id, 'paper_newest');
  assert.deepEqual(latest.assetKeys, ['page_1']);

  // Raw image asset endpoint streams JPEG bytes directly
  const imgResp = await fetch(
    `${baseUrl}/preview-api/${link.token}/papers/paper_newest/assets/page_1`
  );
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.headers.get('content-type'), 'image/jpeg');
  assert.ok((await imgResp.arrayBuffer()).byteLength > 20);

  const papersUrl = `${baseUrl}/preview-api/${link.token}/papers`;
  const others = await fetch(`${papersUrl}/paper_other_user/assets/page_1`);
  assert.equal(others.status, 404, "another account's picture must stay private");
  assert.equal((await fetch(`${papersUrl}/paper_newest/assets/figure_9`)).status, 404);
  const all = await (await fetch(`${papersUrl}/paper_newest/assets`)).json();
  assert.deepEqual(Object.keys(all.assets), ['page_1']);
  assert.equal(all.assets.page_1.ownerId, 'preview');

  // Strictly read-only: non-GET methods are refused
  const postAttempt = await fetch(`${baseUrl}/preview-api/${link.token}/papers`, {
    method: 'POST',
  });
  assert.equal(postAttempt.status, 405);

  // Rotating revokes the old token immediately
  const rotated = await fetch(`${baseUrl}/api/preview-links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-uid': 'owner-1' },
    body: JSON.stringify({ scope: 'library', rotate: true }),
  });
  assert.equal(rotated.status, 201);
  const { link: newLink } = await rotated.json();
  assert.notEqual(newLink.token, link.token);

  const oldCheck = await fetch(`${baseUrl}/preview-api/${link.token}/papers`);
  assert.equal(oldCheck.status, 404);
  const newCheck = await fetch(`${baseUrl}/preview-api/${newLink.token}/papers`);
  assert.equal(newCheck.status, 200);

  // Revoking removes access completely
  const delResp = await fetch(`${baseUrl}/api/preview-links/${newLink.token}`, {
    method: 'DELETE',
    headers: { 'x-test-uid': 'owner-1' },
  });
  assert.equal(delResp.status, 200);
  const afterDel = await fetch(`${baseUrl}/preview-api/${newLink.token}/papers`);
  assert.equal(afterDel.status, 404);
});

test('single-paper preview link cannot view other papers owned by the same user', async () => {
  // Cannot create link for another user's paper
  const forbidden = await fetch(`${baseUrl}/api/preview-links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-uid': 'owner-1' },
    body: JSON.stringify({ scope: 'paper', paperId: 'paper_other_user' }),
  });
  assert.equal(forbidden.status, 404);

  const created = await fetch(`${baseUrl}/api/preview-links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-uid': 'owner-1' },
    body: JSON.stringify({ scope: 'paper', paperId: 'paper_newest' }),
  });
  assert.equal(created.status, 201);
  const { link } = await created.json();

  const allowed = await fetch(`${baseUrl}/preview-api/${link.token}/papers/paper_newest`);
  assert.equal(allowed.status, 200);

  const blocked = await fetch(`${baseUrl}/preview-api/${link.token}/papers/paper_old`);
  assert.equal(blocked.status, 403);
});

test('a used-up database allowance is named, not hidden behind a general failure', async () => {
  const app = express();
  const usedUp = Object.assign(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.'), { code: 8 });
  registerPublicPreviewRoutes(
    app,
    { getToken: () => Promise.reject(usedUp) },
    (_req, _res, next) => next()
  );
  const own = http.createServer(app);
  await new Promise((resolve) => own.listen(0, '127.0.0.1', resolve));
  try {
    const resp = await fetch(`http://127.0.0.1:${own.address().port}/preview-api/${'a'.repeat(32)}/papers`);
    assert.equal(resp.status, 503);
    assert.equal((await resp.json()).code, 'ALLOWANCE_USED_UP');
  } finally {
    own.close();
  }
});
