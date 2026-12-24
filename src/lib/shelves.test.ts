import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { challengeStatus, challengeYear, readInYear } from './challenge.ts';
import { addTag, datesLine, moveToShelf, shelfOf, sortShelf } from './shelves.ts';

const paper = (fields: Partial<PaperDocument>) =>
  ({ id: 'p', title: 'T', progressSegmentIndex: 0, createdAt: 1, ...fields }) as PaperDocument;

test('a paper is shelved by its progress until it is moved by hand', () => {
  assert.equal(shelfOf(paper({})), 'want');
  assert.equal(shelfOf(paper({ progressSegmentIndex: 4 })), 'reading');
  assert.equal(shelfOf(paper({ progressSegmentIndex: 4, shelf: 'dropped' })), 'dropped');
});

test('moving a paper sets and clears its dates', () => {
  assert.deepEqual(moveToShelf(paper({}), 'reading', '2026-12-23'), {
    shelf: 'reading',
    startedOn: '2026-12-23',
    finishedOn: null,
  });
  assert.deepEqual(moveToShelf(paper({ startedOn: '2026-12-20' }), 'read', '2026-12-23'), {
    shelf: 'read',
    finishedOn: '2026-12-23',
  });
});

test('dates read as a range, with the year once', () => {
  const read = { shelf: 'read', startedOn: '2026-12-19', finishedOn: '2026-12-22' } as const;
  assert.equal(datesLine(paper(read)), 'Read Dec 19 to Dec 22, 2026');
  assert.equal(datesLine(paper({ ...read, startedOn: '2025-12-19' })), 'Read Dec 19, 2025 to Dec 22, 2026');
  assert.equal(datesLine(paper({ ...read, startedOn: '2026-12-22' })), 'Read Dec 22, 2026');
});

test('papers without a rating come last in either order', () => {
  const list = [paper({ id: 'none' }), paper({ id: 'low', rating: 2 }), paper({ id: 'high', rating: 4.5 })];
  assert.deepEqual(sortShelf(list, 'rating', false).map((p) => p.id), ['high', 'low', 'none']);
  assert.deepEqual(sortShelf(list, 'rating', true).map((p) => p.id), ['low', 'high', 'none']);
});

test('a tag keeps its first spelling', () => {
  assert.deepEqual(addTag([], '  diffusion ', ['Diffusion']), ['Diffusion']);
  assert.deepEqual(addTag(['Diffusion'], 'DIFFUSION', []), ['Diffusion']);
});

test('only finished papers on the Read shelf count, in the year they were finished', () => {
  const papers = [
    paper({ id: 'a', shelf: 'read', finishedOn: '2026-01-01' }),
    paper({ id: 'b', shelf: 'read', finishedOn: '2025-12-31' }),
    paper({ id: 'c', shelf: 'read' }),
    paper({ id: 'd', shelf: 'dropped' }),
  ];
  assert.deepEqual(readInYear(papers, 2026).map((p) => p.id), ['a']);
});

test('the challenge compares papers read with an even pace', () => {
  const late = new Date(2026, 11, 23, 21);
  const status = challengeStatus(25, 24, late);
  assert.equal(status.daysLeft, 8);
  assert.equal(status.percent, 96);
  assert.equal(status.headline, 'On track to meet your goal');
  assert.equal(challengeStatus(25, 22, late).headline, '2 papers behind schedule');
  assert.equal(challengeStatus(25, 22, late).hint, 'A paper every 3 days gets you there.');
  assert.equal(challengeStatus(24, 5, new Date(2026, 0, 2)).headline, '5 papers ahead of schedule');
  assert.equal(challengeStatus(25, 26, late).headline, 'You reached your goal!');
});

test('December offers next year, unless this year already has a goal', () => {
  const december = new Date(2026, 11, 24);
  assert.equal(challengeYear({}, december), 2027);
  assert.equal(challengeYear({ 2026: 25 }, december), 2026);
  assert.equal(challengeYear({}, new Date(2026, 10, 30)), 2026);
  assert.equal(challengeYear({ 2027: 30 }, new Date(2027, 0, 1)), 2027);
});
