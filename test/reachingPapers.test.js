// Getting papers from arXiv and PubMed Central

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { readPmcFiles } from '../server/openPaper.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('old arXiv numbers are asked for with their subject class', async () => {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(decodeURIComponent(new URL(url).pathname));
    return new Response('%PDF-', { headers: { 'content-type': 'application/pdf' } });
  };
  const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'me' } }), store: {} });
  for (const input of ['math.GT/0309136', 'https://arxiv.org/abs/math.GT/0309136v2', 'cond-mat.stat-mech/0309136', 'hep-th/9901001', 'arxiv.org/pdf/2401.00001v3']) {
    await handler(new Request('http://localhost/api/fetch-arxiv', { method: 'POST', body: JSON.stringify({ input }) }), {});
  }
  assert.deepEqual(asked, ['math.GT/0309136', 'math.GT/0309136v2', 'cond-mat.stat-mech/0309136', 'hep-th/9901001', '2401.00001v3'].map((id) => `/pdf/${id}.pdf`));
});

test('of a paper with several versions, the newest PDF and its own figure are taken', async () => {
  const keys = ['PMC7.1/PMC7.1.pdf', 'PMC7.1/old_Fig1.jpg', 'PMC7.10/PMC7.10.pdf', 'PMC7.10/new_Fig1.jpg', 'PMC7.11/later_Fig1.jpg', 'PMC7.2/PMC7.2.pdf'];
  globalThis.fetch = async () => new Response(keys.map((key) => `<Key>${key}</Key>`).join(''));
  const { pdf, figure } = await readPmcFiles('PMC7');
  assert.deepEqual([pdf, figure].map((url) => new URL(url).pathname), ['/PMC7.10/PMC7.10.pdf', '/PMC7.10/new_Fig1.jpg']);
});

test('a paper from PubMed Central can be downloaded on Cloudflare, but not from where a redirect leads', async () => {
  const pdf = 'https://pmc-oa-opendata.s3.amazonaws.com/PMC7.1/PMC7.1.pdf';
  let moved = false;
  globalThis.fetch = async (url, { redirect = 'follow' } = {}) => {
    // As Cloudflare's own fetch does
    if (redirect !== 'follow' && redirect !== 'manual') throw new TypeError('Invalid redirect value.');
    if (String(url) !== pdf) return new Response('<Key>PMC7.1/PMC7.1.pdf</Key>');
    return moved && redirect === 'manual' ? new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } }) : new Response('%PDF-1.7');
  };
  const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'me' } }), store: {} });
  const status = async () => (await handler(new Request('http://localhost/api/fetch-open-paper', { method: 'POST', body: '{"ref":"PMC7"}' }), {})).status;
  assert.equal(await status(), 200);
  moved = true;
  assert.equal(await status(), 502);
});
