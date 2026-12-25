import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { rankForYou as rankForYouInSteps, type Article } from '../feed/articles.ts';
import { atOnce } from '../steps.ts';
import { forgetCloseness, rankPapers as rankInSteps } from './rank.ts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-06-10T15:00:00Z');

let reads = 0;
/** The text of a paper, which notices when it is read */
const textOf = (body: string) => [
  { type: 'prose', get displayText() {
    reads += 1;
    return body;
  } },
] as unknown as PaperDocument['segments'];

function paper(id: string, title: string, body: string, extra: Partial<PaperDocument> = {}): PaperDocument {
  const at = NOW - 3 * DAY;
  return { id, title, abstract: `${title}.`, sourceRef: `${id}.pdf`, sourceType: 'pdf', progressSegmentIndex: 0, createdAt: at, updatedAt: at, segments: textOf(body), ...extra } as unknown as PaperDocument;
}
const article = (ref: string, title: string, publishedOn = '2026-06-08'): Article => ({
  ref, source: 'arxiv', title, abstract: `${title}, sampled with care.`, authors: 'A. Author', publishedOn, venue: 'arXiv',
});

const folding = paper('folding', 'Protein folding pathways', 'Protein folding pathways cross a barrier of free energy.');
const membranes = paper('membranes', 'Lipid membrane curvature', 'Lipid membrane curvature is measured on vesicles.');
const honey = paper('honey', 'Honey crystals in the cold', 'Honey crystals grow slowly in the cold.');
const library = [folding, membranes, honey];
const articles = [
  article('1', 'Folding pathways of a protein'), article('2', 'Curvature of a lipid membrane'), article('3', 'Cold honey crystals'),
  article('4', 'Vesicles and their membrane curvature', '2026-06-01'), article('5', 'Free energy of protein folding', '2026-05-02'), article('6', 'Galaxy clusters', '2026-01-03'),
];

const change = (id: string, extra: Partial<PaperDocument>) => library.map((p) => (p.id === id ? { ...p, ...extra } : p));
const newText = textOf('Galaxy clusters bend the light of galaxy clusters behind them.');

/** What happens between two visits, and whether the text of any paper has to be read for it */
const changes: { what: string; papers?: PaperDocument[]; from?: Article[]; now?: number; rereads: boolean }[] = [
  { what: 'nothing', rereads: false },
  { what: 'a rating', papers: change('folding', { rating: 1 }), rereads: false },
  { what: 'the one rating that counts for nothing', papers: change('folding', { rating: 2.5 }), rereads: false },
  { what: 'finishing a paper', papers: change('membranes', { shelf: 'read', finishedOn: '2026-06-10' }), rereads: false },
  { what: 'dropping a paper', papers: change('folding', { shelf: 'dropped' }), rereads: false },
  { what: 'scrolling a paper that is on no shelf', papers: change('honey', { progressSegmentIndex: 3, updatedAt: NOW }), rereads: false },
  { what: 'the paper read last coming first', papers: [{ ...honey, updatedAt: NOW }, folding, membranes], rereads: false },
  { what: 'another title', papers: change('honey', { title: 'Galaxy clusters far away' }), rereads: true },
  { what: 'another abstract', papers: change('honey', { abstract: 'Galaxy clusters far away.' }), rereads: true },
  { what: 'reading a paper again', papers: change('honey', { textRev: 2, segments: newText }), rereads: true },
  { what: 'adding a paper', papers: [paper('stars', 'Galaxy clusters far away', 'Galaxy clusters.'), ...library], rereads: true },
  { what: 'deleting a paper', papers: [folding, membranes], rereads: false },
  { what: 'one paper in place of another', papers: [folding, membranes, paper('stars', 'Galaxy clusters far away', 'Galaxy clusters.')], rereads: true },
  { what: 'newer articles', from: [article('7', 'Protein folding in a lipid membrane', '2026-06-10'), ...articles.slice(1)], rereads: false },
  { what: 'an article with another abstract', from: articles.map((a, i) => (i ? a : { ...a, abstract: 'Honey crystals grow slowly.' })), rereads: false },
  { what: 'the same articles from storage', from: structuredClone(articles), rereads: false },
  { what: 'a new day', now: Date.parse('2026-06-11T00:00:01Z'), rereads: false },
  { what: 'the 30th day without reading', now: NOW + 27.5 * DAY, rereads: false },
  { what: 'an empty library', papers: [], rereads: false },
];

beforeEach(forgetCloseness);

const rankForYou = (...from: Parameters<typeof rankForYouInSteps>) => atOnce(rankForYouInSteps(...from));
const rankPapers = (...from: Parameters<typeof rankInSteps>) => atOnce(rankInSteps(...from));
const ranks = { Home: rankForYou, 'the queue': rankPapers } as const;
for (const [place, rank] of Object.entries(ranks)) {
  for (const { what, papers = library, from = articles, now = NOW, rereads } of changes) {
    test(`after ${what}, ${place} is ranked as if for the first time`, () => {
      rank(articles, library, NOW);
      reads = 0;
      const again = rank(from, papers, now);
      const wasRead = reads > 0;
      forgetCloseness();
      assert.deepEqual(again, rank(from, papers, now));
      assert.equal(wasRead, rereads);
    });
  }
}

test('time alone changes the order, on the same day as it would without anything kept', () => {
  // The first paper was opened long ago, so it hardly loses weight any more
  const pair = [{ ...folding, updatedAt: NOW - 400 * DAY }, { ...membranes, rating: 4 }];
  const best = (day: number) => rankPapers(articles.slice(0, 2), pair, NOW + day * DAY)[0].ref;
  const days = Array.from({ length: 180 }, (_, day) => day);
  const kept = days.map(best);
  assert.deepEqual([...new Set(kept)], ['2', '1']);
  assert.deepEqual(kept, days.map((day) => {
    forgetCloseness();
    return best(day);
  }));
});

test('an article that gets too old for the queue leaves it', () => {
  const later = NOW + 40 * DAY;
  assert.ok(rankPapers(articles, [], NOW).some((a) => a.ref === '6'));
  const again = rankPapers(articles, [], later);
  forgetCloseness();
  assert.deepEqual(again, rankPapers(articles, [], later));
  assert.ok(!again.some((a) => a.ref === '6'));
});

test('Home and the queue in turn read the texts only on the first visit', () => {
  for (let visit = 0; visit < 3; visit += 1) {
    if (visit === 1) reads = 0;
    rankForYou(articles, library, NOW);
    rankPapers(articles.slice(0, 4), library, NOW);
  }
  assert.equal(reads, 0);
});

test('after a sign-out nothing is left, and another account gets its own order', () => {
  rankForYou(articles, library, NOW);
  forgetCloseness();
  reads = 0;
  const others = [paper('stars', 'Galaxy clusters far away', 'Galaxy clusters.', { shelf: 'reading' })];
  const [first] = rankForYou(articles, others, NOW).filter((a) => a.reason);
  assert.equal(first.reason, 'Because you’re reading Galaxy clusters far away');
  reads = 0;
  rankForYou(articles, library, NOW);
  assert.ok(reads > 0, 'what was kept for the first account is still there');
});
