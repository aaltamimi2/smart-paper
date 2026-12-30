import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedFrom, cleanLink, pmcIdIn, readLink } from './links.ts';
import { sourceLine, sourceRefOf } from './paperName.ts';
import { hasPages, isOwnDocument, isWebPage, searchPapers } from './paperView.ts';

test('a pasted link is told from a search, and one to arXiv is left to its own reader', () => {
  assert.equal(readLink(' https://example.org/a/b.pdf '), 'https://example.org/a/b.pdf');
  assert.equal(readLink('<https://example.org/a>'), 'https://example.org/a');
  assert.equal(readLink('example.org/essay.html'), 'https://example.org/essay.html');
  assert.equal(readLink('www.example.org'), 'https://www.example.org/');
  assert.equal(readLink('10.1234/abc.5'), 'https://doi.org/10.1234/abc.5');
  assert.equal(readLink('doi:10.1234/abc.5'), 'https://doi.org/10.1234/abc.5');
  for (const text of ['', 'lipid rafts', 'e.g. drops', 'node.js', 'drops and/or rafts', 'https://a.org/1 https://a.org/2', 'https://arxiv.org/abs/2501.10000', '2501.10000', 'https://localhost/x', 'ftp://example.org/x', 'https://']) assert.equal(readLink(text), null, text);
});

test('an address is kept without what tracks the reader, and finds its article again', () => {
  const link = 'https://example.org/essay?id=7&utm_source=mail&fbclid=x#part-2';
  assert.equal(cleanLink(link), 'https://example.org/essay?id=7');
  assert.ok(cleanLink(`https://example.org/essay?q=${'x'.repeat(400)}`).length <= 280);
  const papers = [{ sourceRef: 'a.pdf' }, { sourceRef: 'https://example.org/essay?id=7' }];
  assert.equal(addedFrom(papers, link), papers[1]);
  assert.equal(addedFrom(papers, 'https://example.org/other'), undefined);
});

test('an article at PubMed Central is known by its number', () => {
  assert.equal(pmcIdIn('https://pmc.ncbi.nlm.nih.gov/articles/PMC8371605/'), 'PMC8371605');
  assert.equal(pmcIdIn('https://www.ncbi.nlm.nih.gov/pmc/articles/pmc8371605/#s2'), 'PMC8371605');
  assert.equal(pmcIdIn('https://example.org/PMC8371605'), null);
});

test('a web page has no pages, but is nobody’s private document', () => {
  const page = { title: 'An essay', sourceType: 'pdf' as const, sourceRef: 'https://example.org/essay' };
  const word = { title: 'My draft', sourceType: 'pdf' as const, sourceRef: 'draft.docx' };
  const pdf = { title: 'A paper', sourceType: 'pdf' as const, sourceRef: 'paper.pdf' };
  assert.deepEqual([page, word, pdf].map(isWebPage), [true, false, false]);
  assert.deepEqual([page, word, pdf].map(isOwnDocument), [false, true, false]);
  assert.deepEqual([page, word, pdf].map(hasPages), [false, false, true]);
  assert.equal(sourceRefOf(page), page.sourceRef);
  assert.equal(sourceLine(page), 'example.org');
  assert.equal(searchPapers([], 'https://example.org/essay'), null);
});
