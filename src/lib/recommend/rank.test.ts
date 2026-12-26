import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { atOnce } from '../steps.ts';
import { rankPapers, searchGroups, searchPhrases, type Candidate } from './rank.ts';

const NOW = Date.parse('2026-06-01');

function paper(title: string, abstract: string, extra: Partial<PaperDocument> = {}): PaperDocument {
  return { id: title, title, abstract, sourceRef: `${title}.pdf`, sourceType: 'pdf', progressSegmentIndex: 0, createdAt: NOW, updatedAt: NOW, segments: [], ...extra } as unknown as PaperDocument;
}

function candidate(ref: string, title: string, abstract: string, extra: Partial<Candidate> = {}): Candidate {
  return { ref, source: 'arxiv', title, abstract, authors: 'A. Author', publishedOn: '2026-05-20', venue: 'arXiv', ...extra };
}

const folding = paper('Protein folding with diffusion models', 'Protein folding is hard. We use diffusion to sample protein folding pathways.');
const transformer = paper('Attention mechanisms for machine translation', 'Attention mechanisms improve machine translation and replace recurrence.');

const foldingNew = candidate('2605.00001', 'Sampling protein folding pathways', 'Diffusion samples protein folding pathways faster.');
const translationNew = candidate('2605.00002', 'Sparse attention for machine translation', 'Sparse attention mechanisms speed up machine translation.');
const unrelated = candidate('2605.00003', 'Galaxy clusters at high redshift', 'We measure galaxy clusters with a telescope.', { votes: 900 });
const pool = [unrelated, translationNew, foldingNew];
const refs = (papers: PaperDocument[], from = pool) => atOnce(rankPapers(from, papers, NOW)).map((r) => r.ref);

test('a single paper is enough to choose by', () => {
  assert.deepEqual(refs([folding]), ['2605.00001']);
  assert.equal(atOnce(rankPapers(pool, [{ ...folding, shelf: 'reading' }], NOW))[0].reason, 'Because you’re reading Protein folding with diffusion models');
});

test('an empty library gets the most popular papers', () => {
  const picks = atOnce(rankPapers(pool, [], NOW));
  assert.equal(picks[0].ref, '2605.00003');
  assert.equal(picks[0].reason, 'Popular with AI researchers now');
});

test('a paper being read outweighs one that waits', () => {
  assert.equal(refs([{ ...folding, shelf: 'want' }, { ...transformer, shelf: 'reading' }])[0], '2605.00002');
  assert.equal(refs([{ ...folding, shelf: 'reading' }, { ...transformer, shelf: 'want' }])[0], '2605.00001');
});

test('papers given up on or rated low do not steer the search or bring in similar ones', () => {
  const library = [folding, { ...transformer, shelf: 'dropped' as const }];
  assert.deepEqual(refs(library), ['2605.00001']);
  assert.deepEqual(refs([folding, { ...transformer, shelf: 'read', rating: 1 }]), ['2605.00001']);
  assert.equal(atOnce(searchGroups(library, NOW)).length, 1);
});

test('votes decide between equally close papers', () => {
  const twin = { ...foldingNew, ref: '2605.00009', title: 'Protein folding pathways, sampling', votes: 80 };
  assert.equal(refs([folding], [foldingNew, twin])[0], '2605.00009');
});

test('papers already in the library are left out, by ID in any version or by title', () => {
  assert.deepEqual(refs([{ ...folding, sourceRef: '2605.00001v2' }]), []);
  assert.deepEqual(refs([folding, paper('Sampling Protein Folding Pathways.', '')]), []);
});

test('the same paper from two archives is listed once', () => {
  assert.equal(refs([folding], [foldingNew, { ...foldingNew, ref: 'PMC1', source: 'pmc' }]).length, 1);
});

test('one shelf paper does not crowd out the others', () => {
  const many = Array.from({ length: 12 }, (_, i) =>
    candidate(`2605.1${i}`, `Sampling protein folding pathways ${'abcdefghijkl'[i]}x`, 'Diffusion samples protein folding pathways.')
  );
  assert.ok(refs([folding, transformer], [...many, translationNew]).includes('2605.00002'));
});

test('search phrases name the subject, not the filler', () => {
  const phrases = atOnce(searchPhrases(folding));
  assert.ok(phrases.includes('protein folding'));
  for (const phrase of phrases) assert.match(phrase, /^[a-z0-9][a-z0-9 -]*[a-z0-9]$/);
});

test('single words come after the phrases, for papers that use other phrases', () => {
  const terms = atOnce(searchPhrases(folding));
  const isPhrase = terms.map((t) => t.includes(' '));
  assert.ok(terms.includes('folding') && terms.includes('diffusion'));
  assert.deepEqual(isPhrase, [...isPhrase].sort((a, b) => Number(b) - Number(a)));
});

test('many papers on one subject leave room for the reader’s other subjects', () => {
  const same = Array.from({ length: 9 }, (_, i) => ({ ...folding, id: `folding ${i}`, shelf: 'reading' as const }));
  const groups = atOnce(searchGroups([...same, { ...transformer, shelf: 'want' }], NOW));
  assert.equal(groups.length, 6);
  assert.ok(groups[1].includes('machine translation'), JSON.stringify(groups[1]));
});

test('what can only be opened at its publisher is not put into the queue', () => {
  assert.deepEqual(refs([folding], [{ ...foldingNew, source: 'doi' }, translationNew]), []);
});

test('nothing from a Word file is searched for, but it still counts in the ranking', () => {
  const draft = { ...folding, sourceRef: 'my draft.docx' };
  assert.deepEqual(atOnce(searchGroups([{ ...folding, sourceRef: 'My notes.DOCM' }], NOW)), []);
  assert.deepEqual(atOnce(searchGroups([draft], NOW)), []);
  assert.deepEqual(atOnce(searchGroups([{ ...folding, sourceRef: 'my template.dotx' }], NOW)), []);
  assert.deepEqual(refs([draft]), ['2605.00001']);
});

test('old papers are not suggested, however popular', () => {
  assert.deepEqual(refs([folding], [{ ...foldingNew, publishedOn: '2023-10-14', votes: 500 }]), []);
});

test('a title of common words still gives phrases, from the abstract', () => {
  const phrases = atOnce(searchPhrases(paper('Attention Is All You Need', transformer.abstract)));
  assert.ok(phrases.includes('attention mechanisms') && phrases.includes('machine translation'));
});

test('a library paper saved under its file name is not suggested back', () => {
  const unnamed = paper('acs.jctc.0c00000', `This article is licensed under CC-BY 4.0 ABSTRACT: ${foldingNew.abstract}`);
  const picks = atOnce(rankPapers([foldingNew, { ...foldingNew, ref: 'PMC9', title: 'Folding of a membrane protein', abstract: 'We watch a membrane protein folding.' }], [unnamed], NOW));
  assert.deepEqual(picks.map((p) => p.ref), ['PMC9']);
  assert.equal(picks[0].reason, 'Because you want to read one of your papers');
});

test('a paper is gone through a piece at a time, and once, wherever the reader is in it', () => {
  const { normalize } = String.prototype;
  // Every text is normalized before its words are taken
  let read = 0;
  String.prototype.normalize = function (form) {
    read += this.length;
    return normalize.call(this, form);
  };
  try {
    const text = 'the model learns a shared representation of molecular structure '.repeat(3000);
    const long = { ...folding, segments: [{ type: 'prose', displayText: text }] } as unknown as PaperDocument;
    const work = rankPapers(pool, [long], NOW);
    let longest = 0;
    let all = 0;
    for (let step = work.next(); ; step = work.next()) {
      [longest, all, read] = [Math.max(longest, read), all + read, 0];
      if (step.done) break;
    }
    assert.ok(all >= text.length && longest < 10_000, `${longest} of ${all} characters at once`);
    atOnce(searchPhrases(long));
    read = 0;
    const moved = { ...long, progressSegmentIndex: 7, updatedAt: NOW + 1 };
    atOnce(rankPapers(pool, [moved], NOW));
    atOnce(searchPhrases(moved));
    assert.ok(read < 10_000, `${read} characters were read again`);
  } finally {
    String.prototype.normalize = normalize;
  }
});
