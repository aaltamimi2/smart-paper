// The home page's articles on Cloudflare, where each request can reach another process: answers are
// kept in KV, shown at once when they are old, and replaced by the request that waits for new ones.
import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';

const DAY_MS = 86_400_000;
const today = new Date().toISOString().slice(0, 10);
const ABSTRACT = 'We simulate lipid membranes in water. '.repeat(8);
const realFetch = globalThis.fetch;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

let handle;
let asked = [];
let isCrossrefDown = false;
let title = 'First';
let kv;
let background;

function archives(url) {
  const { hostname } = new URL(url);
  asked.push(hostname);
  if (hostname === 'www.ebi.ac.uk') {
    const result = [{ doi: `10.1038/${title}`, title, abstractText: ABSTRACT, firstPublicationDate: today, journalInfo: { journal: { title: 'Nature' } } }];
    return Response.json({ resultList: { result } });
  }
  if (hostname === 'api.crossref.org') {
    if (isCrossrefDown) return new Response('', { status: 429 });
    const [y, m, d] = today.split('-').map(Number);
    return Response.json({ message: { items: [{ DOI: '10.26434/chemrxiv-1', title: ['A preprint'], abstract: ABSTRACT, posted: { 'date-parts': [[y, m, d]] } }] } });
  }
  if (hostname === 'huggingface.co') return Response.json([]);
  return new Response('<feed></feed>');
}

function createKv() {
  const map = new Map();
  return {
    map,
    async getWithMetadata(key) {
      return map.get(key) ?? { value: null, metadata: null };
    },
    async put(key, value, { metadata, expirationTtl }) {
      assert.ok(expirationTtl > 0, 'kept articles expire');
      map.set(key, { value, metadata });
    },
  };
}

before(async () => {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true });
  globalThis.fetch = async (url) => archives(String(url));
  const { createWorkerHandler } = await import('../cloudflare/worker.js');
  // Imported only now, because it looks at `navigator` as it loads
  const { pauses } = await import('../server/archives.js');
  mock.method(pauses, 'wait', async () => {});
  handle = createWorkerHandler({ store: {}, verifyAuth: async () => ({ ok: true, user: { uid: 'a', email: 'a' } }) });
});
after(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, 'navigator', realNavigator);
});
beforeEach(() => {
  asked = [];
  isCrossrefDown = false;
  title = 'First';
  kv = createKv();
  background = [];
});

async function hot(body = {}) {
  const request = new Request('https://x/api/feed/hot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const response = await handle(request, { BLOBS: kv }, { waitUntil: (work) => background.push(work) });
  assert.equal(response.status, 200);
  const { papers } = await response.json();
  return { titles: papers.map((p) => p.title).sort(), due: response.headers.get('X-Feed-Due') === '1' };
}
const makeOlder = (ms) => {
  for (const entry of kv.map.values()) entry.metadata = { ...entry.metadata, at: entry.metadata.at - ms };
};

test('the first visit gets a first look, and the waiting request keeps the whole answer for every process', async () => {
  assert.deepEqual(await hot(), { titles: ['First'], due: true });
  assert.equal(kv.map.size, 0);
  assert.deepEqual(await hot({ wait: true }), { titles: ['A preprint', 'First'], due: false });
  assert.equal(background.length, 1, 'it is finished also when the reader leaves');
  asked = [];
  assert.deepEqual(await hot(), { titles: ['A preprint', 'First'], due: false });
  assert.deepEqual(asked, []);
});

test('an old answer is shown at once, and waiting brings the new one', async () => {
  await hot({ wait: true });
  makeOlder(DAY_MS);
  asked = [];
  title = 'Second';
  assert.deepEqual(await hot(), { titles: ['A preprint', 'First'], due: true });
  assert.deepEqual(asked, [], 'nothing holds it up');
  assert.deepEqual(await hot({ wait: true }), { titles: ['A preprint', 'Second'], due: false });
});

test('while an archive is down, its articles from last time stay, and it is asked again soon', async () => {
  await hot({ wait: true });
  makeOlder(DAY_MS);
  isCrossrefDown = true;
  title = 'Second';
  assert.deepEqual((await hot({ wait: true })).titles, ['A preprint', 'First', 'Second']);
  assert.equal((await hot()).due, false);
  makeOlder(6 * 60_000);
  assert.equal((await hot()).due, true);
});

test('storage trouble only means that nothing is kept', async () => {
  kv.getWithMetadata = kv.put = async () => {
    throw new Error('over the daily limit');
  };
  assert.deepEqual(await hot({ wait: true }), { titles: ['A preprint', 'First'], due: false });
});
