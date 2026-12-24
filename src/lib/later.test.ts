import assert from 'node:assert/strict';
import { test } from 'node:test';
import { later, PartMissingError } from './later.ts';

test('a part is fetched once, and again only after it failed', async () => {
  let calls = 0;
  const part = later(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('Failed to fetch dynamically imported module');
    return 'part';
  });
  await assert.rejects(part(), PartMissingError);
  assert.deepEqual(await Promise.all([part(), part()]), ['part', 'part']);
  assert.equal(calls, 2);
});
