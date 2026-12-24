import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readNames, tidyNames, withListing } from '../../src/lib/reading/authors.ts';

test('names are told apart from memberships, marks and contributions', () => {
  assert.deepEqual(readNames('Ada Example∗, Bo C. Sample, Jr., Senior Member, IEEE, and Cy de Test').names, ['Ada Example', 'Bo C. Sample Jr.', 'Cy de Test']);
  assert.deepEqual(readNames('Ada Example [ran the tests, wrote it], Zoë van der Glas & Jean-Luc O’Neil').names, ['Ada Example', 'Zoë van der Glas', 'Jean-Luc O’Neil']);
  assert.deepEqual(readNames('Ada Example, University of Glass'), { names: ['Ada Example'], others: ['University of Glass'] });
});

test('institutions, memberships and a stray "and" are taken out of a list of names', () => {
  assert.deepEqual(tidyNames(['Ada Example', 'and Bo Sample', 'Member', 'IEEE', 'Glass Group', 'Drop Lab', 'and', 'S']), ['Ada Example', 'Bo Sample', 'S']);
});

test('title and authors come from arXiv\'s listing when it is the same paper', () => {
  const doc = { title: 'SLOW DROPS ON GLASS', authors: 'Website, Code' };
  const listing = { title: 'Slow Drops on Glass -- A Study', authors: ['Zoé Müller', 'Bo Sample Jr.'] };
  assert.deepEqual(withListing(doc, listing, 'SLOW DROPS ON GLASS Zoe Mu\u0308ller'), { title: 'Slow Drops on Glass – A Study', authors: 'Zoé Müller, Bo Sample Jr.' });
  assert.equal(withListing(doc, listing, 'Another paper by Ada Example'), doc);
});

test('a title with formulas stays as the paper has it', () => {
  const listing = { title: 'Drops of $\\mathrm{H_2O}$ on warm glass', authors: ['Ada Example'] };
  assert.equal(withListing({ title: 'Drops of H2O on warm glass', authors: '' }, listing, 'Ada Example').title, 'Drops of H2O on warm glass');
  assert.equal(withListing({ title: 'Journal of Glass', authors: '' }, listing, 'Ada Example').title, listing.title);
});
