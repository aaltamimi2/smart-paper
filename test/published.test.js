import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCrossrefWork } from '../server/published.js';

test('Crossref dates keep the exactness they were given with', () => {
  const on = (parts) => readCrossrefWork({ title: ['A <i>paper</i>'], published: { 'date-parts': [parts] } });
  assert.deepEqual(on([2022, 5]), { title: 'A paper', publishedOn: '2022-05' });
  assert.equal(on([2020, 12, 15]).publishedOn, '2020-12-15');
  assert.equal(on([1998]).publishedOn, '1998');
  assert.equal(on([null]).publishedOn, '');
  assert.deepEqual(readCrossrefWork(undefined), { title: '', publishedOn: '' });
});
