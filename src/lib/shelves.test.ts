import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { challengeOf, challengeStatus, challengeYear, readForYear } from './challenge.ts';
import { addTag, datesLine, moveToShelf, shelfOf, sortLine, sortPapers, type PaperSort } from './shelves.ts';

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
  assert.deepEqual(sortPapers(list, 'rating', false).map((p) => p.id), ['high', 'low', 'none']);
  assert.deepEqual(sortPapers(list, 'rating', true).map((p) => p.id), ['low', 'high', 'none']);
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
    paper({ id: 'd', shelf: 'dropped', finishedOn: '2026-05-01' }),
  ];
  assert.deepEqual(readForYear(papers, 2026).map((p) => p.id), ['a']);
});

test('the challenge compares papers read with an even pace', () => {
  const late = new Date(2026, 11, 23, 21);
  const status = challengeStatus(2026, 25, 24, late);
  assert.equal(status.daysLeft, 8);
  assert.equal(status.percent, 96);
  assert.equal(status.headline, 'On track to meet your goal');
  assert.equal(challengeStatus(2026, 25, 22, late).headline, '2 papers behind schedule');
  assert.equal(challengeStatus(2026, 25, 22, late).hint, 'A paper every 3 days gets you there.');
  assert.equal(challengeStatus(2026, 24, 5, new Date(2026, 0, 2)).headline, '5 papers ahead of schedule');
  assert.equal(challengeStatus(2026, 25, 26, late).headline, 'You reached your goal!');
});

test('an untouched challenge says when the first paper is due, and is behind the day after', () => {
  const on = (day: number) => challengeStatus(2027, 100, 0, new Date(2026, 11, day)).headline;
  assert.equal(on(24), 'Finish your first paper by Dec 26, 2026');
  assert.equal(on(26), 'Finish your first paper by Dec 26, 2026');
  assert.equal(on(27), '1 paper behind schedule');
});

test('December offers next year, unless this year already has a goal', () => {
  const december = new Date(2027, 11, 24);
  assert.equal(challengeYear({}, december), 2028);
  assert.equal(challengeYear({ 2027: 25 }, december), 2027);
  assert.equal(challengeYear({}, new Date(2026, 10, 30)), 2026);
  assert.equal(challengeYear({ 2027: 30 }, new Date(2027, 0, 1)), 2027);
});

test('the 2027 challenge runs from December 24, 2026 to the end of 2027', () => {
  const days = ['2026-12-23', '2026-12-24', '2026-12-31', '2027-01-01', '2027-12-31', '2028-01-01'];
  assert.deepEqual(days.map(challengeOf), [2026, 2027, 2027, 2027, 2027, 2028]);
  const papers = days.map((day) => paper({ id: day, shelf: 'read', finishedOn: day }));
  assert.deepEqual(readForYear(papers, 2027).map((p) => p.id), days.slice(1, 5).reverse());
  assert.deepEqual(readForYear(papers, 2026).map((p) => p.id), ['2026-12-23']);

  assert.equal(challengeYear({ 2026: 25, 2027: 100 }, new Date(2026, 11, 23)), 2026);
  assert.equal(challengeYear({ 2026: 25, 2027: 100 }, new Date(2026, 11, 24)), 2027);

  const first = challengeStatus(2027, 100, 1, new Date(2026, 11, 24, 23));
  assert.equal(first.daysLeft, 372);
  assert.equal(first.headline, '1 paper ahead of schedule');
  const last = challengeStatus(2027, 100, 99, new Date(2027, 11, 31, 23));
  assert.equal(last.daysLeft, 0);
  assert.equal(last.yearFraction, 1);
});

test('the full library sorts by when papers were added, opened and published', () => {
  const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
  const list = [
    paper({ id: 'old', createdAt: at('2026-12-01'), openedAt: at('2026-12-20'), publishedOn: '2022-05' }),
    paper({ id: 'new', createdAt: at('2026-12-10'), sourceType: 'arxiv', sourceRef: '2612.24306v1' }),
    // Read before openings were kept
    paper({ id: 'read', createdAt: at('2026-12-05'), publishedOn: '', position: { segmentIndex: 3, word: 0, at: at('2026-12-22') } }),
  ];
  const order = (sort: PaperSort, reversed = false, addedAt?: Record<string, number>) => sortPapers(list, sort, reversed, addedAt).map((p) => p.id);
  assert.deepEqual(order('added'), ['new', 'read', 'old']);
  assert.deepEqual(order('added', false, { old: 9, new: 8, read: 7 }), ['old', 'new', 'read'], 'a project has times of its own');
  assert.deepEqual(order('opened'), ['read', 'old', 'new']);
  assert.deepEqual(order('opened', true), ['old', 'read', 'new'], 'one without a date stays last');
  assert.deepEqual(order('published'), ['new', 'old', 'read']);
  assert.deepEqual(order('published', true), ['old', 'new', 'read']);
  assert.deepEqual(sortPapers(list, 'published', false).map((p) => sortLine(p, 'published')), ['Published Dec 2026', 'Published May 2022', 'No publication date']);
  assert.deepEqual(sortPapers(list, 'opened', false).map((p) => sortLine(p, 'opened')), ['Opened Dec 22, 2026', 'Opened Dec 20, 2026', 'No opening date']);
});
