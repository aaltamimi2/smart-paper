// What a shared link shows of the reader's own

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';

test('a link to one paper doesn’t tell where and when its owner last read, and one to the library does', async () => {
  const paper = { id: 'p', ownerId: 'me', title: 'Gels', openedAt: 5, position: { segmentIndex: 7, word: 2, at: 5 }, progressSegmentIndex: 7 };
  const seen = async (scope, path) => {
    const store = {
      getToken: async (token) => ({ token, ownerId: 'me', scope, paperId: 'p', active: true }),
      getPapersById: async () => [paper],
      ownsPaper: async () => true,
      listPapersForOwner: async () => [paper],
      getLatestPaper: async () => paper,
      listAssetsForPaper: async () => ({}),
    };
    const response = await createWorkerHandler({ store })(new Request(`http://localhost/preview-api/${'t'.repeat(32)}/${path}`), {});
    const body = await response.json();
    return body.paper ?? body.papers[0];
  };
  for (const path of ['papers', 'latest', 'papers/p']) {
    const { position, progressSegmentIndex, title } = await seen('paper', path);
    assert.deepEqual([title, position, progressSegmentIndex], ['Gels', undefined, 0], path);
    assert.equal((await seen('library', path)).position.segmentIndex, 7, path);
  }
});
