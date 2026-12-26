import assert from 'node:assert/strict';
import test from 'node:test';
import { RANKED } from './impact.ts';
import { JOURNALS } from './journals.ts';

test('every journal of the list has an impact factor, and the highest come first', () => {
  assert.equal(RANKED.length, JOURNALS.flatMap((g) => g.journals).length);
  assert.deepEqual(RANKED.filter((j) => !(j.impact > 0)).map((j) => j.name), []);
  assert.deepEqual(RANKED.map((j) => j.impact), RANKED.map((j) => j.impact).sort((a, b) => b - a));
});

test('every journal has a website of its own', () => {
  assert.deepEqual(RANKED.filter((j) => !/^https:\/\/[\w.-]+\/\S*$/.test(j.website)).map((j) => j.name), []);
  assert.equal(new Set(RANKED.map((j) => j.website)).size, RANKED.length);
});

test('news and meeting abstracts don’t push a journal down', () => {
  const placeOf = (name: string) => RANKED.findIndex((j) => j.name === name);
  assert.ok(placeOf('Nature') < 10);
  assert.ok(placeOf('Science') < 15);
  assert.ok(placeOf('Biophysical Journal') < placeOf('Biochemistry'));
});
