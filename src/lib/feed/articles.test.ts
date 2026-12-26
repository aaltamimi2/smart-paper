import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { atOnce } from '../steps.ts';
import { addTopics, mergeFollowed, pageOf, publisherOf, rankForYou, type Article, type FoundFor } from './articles.ts';
import { authorKey, journalKey } from './following.ts';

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

const letters = 'abcdefghijkl';
const onLipids = (i: number, extra: Partial<Article> = {}) =>
  article(`Lipid membrane simulations ${letters[i]}x`, { abstract: 'Coarse-grained simulations of lipid membrane curvature.', ...extra });
const lipids = paper('Simulations of lipid membranes', 'Lipid membrane simulations with a coarse-grained model.');

test('two of three articles are close to the library, and the third is what everyone reads', () => {
  const near = Array.from({ length: 6 }, (_, i) => onLipids(i));
  const hot = Array.from({ length: 6 }, (_, i) => article(`Galaxy cluster ${letters[i]}x`, { abstract: 'We observe galaxy clusters.', source: 'arxiv', venue: 'arXiv', votes: 900 }));
  const isNear = atOnce(rankForYou([...hot, ...near], [lipids], NOW)).map((a) => a.title.startsWith('Lipid'));
  assert.deepEqual(isNear, [true, true, false, true, true, false, true, true, false, false, false, false]);
});

test('the papers of the library take turns', () => {
  const near = Array.from({ length: 6 }, (_, i) => onLipids(i));
  const other = article('Bronze age pottery kilns', { abstract: 'Bronze age kilns for pottery.', publishedOn: '2026-05-10' });
  const first = atOnce(rankForYou([...near, other], [lipids, paper('Kilns for bronze age pottery', 'How pottery kilns of the bronze age were fired.')], NOW)).slice(0, 3);
  assert.ok(first.some((a) => a.title === other.title), first.map((a) => a.title).join(', '));
});

test('of two equally close articles the newer one comes first', () => {
  const listed = atOnce(rankForYou([onLipids(0, { publishedOn: '2026-03-20' }), onLipids(1)], [lipids], NOW));
  assert.deepEqual(listed.map((a) => a.publishedOn), ['2026-05-30', '2026-03-20']);
});

test('a new paper by a followed author is there whatever it is about, and an old one is not', () => {
  const key = authorKey({ name: 'Anna Berg', family: 'Berg' });
  const near = Array.from({ length: 6 }, (_, i) => onLipids(i));
  const theirs = [article('Clocks made of ice', { abstract: 'We build clocks.' }), article('Clocks made of sand', { abstract: 'We build clocks.', publishedOn: '2025-12-01' })];
  const listed = atOnce(rankForYou(near, [lipids], NOW, [{ key, articles: theirs }]));
  assert.ok(listed.slice(0, 3).some((a) => a.title === 'Clocks made of ice' && a.reason === 'By Anna Berg'));
  assert.ok(!listed.some((a) => a.title === 'Clocks made of sand'));
});

test('the articles of a followed journal move up, and stay behind those close to the library', () => {
  const others = Array.from({ length: 4 }, (_, i) => article(`Galaxy cluster ${letters[i]}x`, { abstract: 'We observe galaxy clusters.', venue: `Journal ${i}` }));
  const theirs = article('Clocks made of ice', { abstract: 'We build clocks.', venue: 'Clock Letters' });
  const ranked = (followed: FoundFor[]) => atOnce(rankForYou([onLipids(0), onLipids(1), ...others, theirs], [lipids], NOW, followed));
  const place = (followed: FoundFor[]) => ranked(followed).findIndex((a) => a.title === theirs.title);
  const followed = [{ key: journalKey({ issn: '1234-5678' }), articles: [theirs] }];
  assert.equal(place(followed), 2);
  assert.ok(place([]) > 2);
  assert.equal(ranked(followed)[2].reason, 'New in a journal you follow');
});

test('the copy that opens here is the one listed', () => {
  const listed = atOnce(rankForYou([article('Same work'), article('Same work.', { ref: 'PMC1', source: 'pmc' })], [], NOW));
  assert.deepEqual(listed.map((a) => a.ref), ['PMC1']);
});

const MARTINI = 'topic martini';
const MD = 'topic MD';
const JACS = 'journal 1520-5126';
const ANN = 'author {"name":"Ann One","family":"One"}';

test('what is followed is merged, the newest first, and knows where each article came from', () => {
  const both = article('Martini MD', { publishedOn: '2026-05-01' });
  const merged = mergeFollowed([
    { key: MARTINI, articles: [both] },
    { key: MD, articles: [article('New MD'), both] },
    { key: ANN, articles: [article('Old work of Ann', { publishedOn: '2026-01-01' })] },
  ], []);
  assert.deepEqual(merged.map((a) => [a.title, a.from, a.reason]), [
    ['New MD', [MD], undefined], ['Martini MD', [MARTINI, MD], undefined], ['Old work of Ann', [ANN], 'By Ann One'],
  ]);
});

test('a journal with twenty articles a day leaves room for a topic, an author and a quiet journal', () => {
  const busy = Array.from({ length: 40 }, (_, i) => article(`Busy ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${i > 25 ? 'x' : 'y'}`, { publishedOn: i < 20 ? '2026-05-30' : '2026-05-29' }));
  const others = ['Topical', 'By Ann', 'Quiet'].map((title, i) => article(title, { publishedOn: `2026-05-${27 - i}` }));
  const merged = mergeFollowed([
    { key: JACS, articles: busy },
    { key: MD, articles: [others[0]] },
    { key: ANN, articles: [others[1]] },
    { key: 'journal 2451-9294', articles: [others[2]] },
  ], []);
  const first = merged.slice(0, 12).map((a) => a.title);
  for (const { title } of others) assert.ok(first.includes(title), first.join(', '));
  assert.equal(merged.length, 43, 'none is lost');
  const dates = merged.filter((a) => a.from[0] === JACS).map((a) => a.publishedOn);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'within a journal the newest come first');
});

test('a paper of the library is left out of a topic, but shows in its journal', () => {
  const own = article('Mine already');
  const library = [paper(own.title, '')];
  assert.deepEqual(mergeFollowed([{ key: MD, articles: [own] }], library), []);
  assert.deepEqual(mergeFollowed([{ key: MD, articles: [own] }, { key: JACS, articles: [own] }], library).map((a) => a.title), [own.title]);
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
