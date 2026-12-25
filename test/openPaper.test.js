import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerHandler } from '../cloudflare/worker.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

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
