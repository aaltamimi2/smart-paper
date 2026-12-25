import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { atOnce } from '../steps.ts';
import { addTopics, mergeTopics, pageOf, publisherOf, rankForYou, type Article } from './articles.ts';

const NOW = Date.parse('2026-06-01');
const article = (title: string, extra: Partial<Article> = {}): Article => ({
  ref: title, source: 'doi', title, abstract: '', authors: 'A. Author', publishedOn: '2026-05-30', venue: 'A Journal', ...extra,
});
const paper = (title: string, abstract: string) =>
  ({ id: title, title, abstract, sourceRef: 'x.pdf', progressSegmentIndex: 0, createdAt: NOW, updatedAt: NOW, segments: [], shelf: 'reading' }) as unknown as PaperDocument;

test('sources take turns, however many votes one of them has', () => {
  const voted = Array.from({ length: 10 }, (_, i) => article(`Voted ${'abcdefghij'[i]}`, { source: 'arxiv', venue: 'arXiv', votes: 300 }));
  const others = ['Nature', 'Science', 'ChemRxiv', 'Journal of the American Chemical Society'].map((venue) => article(`One in ${venue}`, { venue }));
  const venues = atOnce(rankForYou([...voted, ...others], [], NOW)).slice(0, 7).map((a) => a.venue);
  assert.ok(new Set(venues).size >= 4, venues.join(', '));
});

test('an article close to the shelves moves up and says why', () => {
  const near = article('Lipid membrane simulations', { abstract: 'Coarse-grained simulations of lipid membrane curvature.' });
  const far = Array.from({ length: 6 }, (_, i) => article(`Galaxy cluster ${'abcdef'[i]}`, { abstract: 'We observe galaxy clusters.' }));
  const [first] = atOnce(rankForYou([...far, near], [paper('Simulations of lipid membranes', 'Lipid membrane simulations with a coarse-grained model.')], NOW));
  assert.equal(first.title, near.title);
  assert.match(first.reason ?? '', /^Because you’re reading/);
});

test('the copy that opens here is the one listed', () => {
  const listed = atOnce(rankForYou([article('Same work'), article('Same work.', { ref: 'PMC1', source: 'pmc' })], [], NOW));
  assert.deepEqual(listed.map((a) => a.ref), ['PMC1']);
});

test('followed topics are merged, the newest first', () => {
  const both = article('Martini MD', { publishedOn: '2026-05-01' });
  const merged = mergeTopics([
    { topic: 'martini', articles: [both] },
    { topic: 'MD', articles: [article('New MD'), both] },
  ], []);
  assert.deepEqual(merged.map((a) => [a.title, a.topics]), [['New MD', ['MD']], ['Martini MD', ['martini', 'MD']]]);
});

test('topics are split at commas and kept once', () => {
  assert.deepEqual(addTopics(['MD'], ' martini  simulations, md, QM/MM '), ['MD', 'martini simulations', 'QM/MM']);
  for (const typed of ['', ' , ', 'x', '"a" OR b']) assert.equal(addTopics([], typed), null);
});

test('closed articles lead to their publisher', () => {
  const acs = article('x', { ref: '10.1021/acs.jctc.6c00001' });
  assert.equal(publisherOf(acs), 'ACS');
  assert.equal(pageOf(acs), 'https://doi.org/10.1021/acs.jctc.6c00001');
  assert.equal(publisherOf(article('y', { ref: '10.9999/z' })), 'the publisher');
});
