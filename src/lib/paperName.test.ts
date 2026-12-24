import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paperSlug, sourceLine, sourceRefOf, titleWithoutHeading } from './paperName.ts';

const title = 'Effects of cholesterol on the mechanism of fengycin, a biofungicide';
const from = (sourceRef: string, sourceType: 'pdf' | 'arxiv' = 'pdf') => ({ title, sourceType, sourceRef });

test('an uploaded file is named after its paper', () => {
  const name = 'effects-of-cholesterol-on-the-mechanism-of-fengycin-a-biofungicide';
  assert.equal(sourceRefOf(from('main.pdf')), `${name}.pdf`);
  assert.equal(sourceRefOf(from('main')), `${name}.pdf`, 'a file without an ending was a PDF');
  assert.equal(sourceRefOf(from('')), `${name}.pdf`);
  assert.equal(sourceRefOf(from('final v2.DOCX')), `${name}.docx`, 'Word documents are told apart by their ending');
  assert.equal(sourceRefOf(from(`${name}.pdf`)), `${name}.pdf`, 'naming it again changes nothing');
  assert.equal(sourceRefOf(from('2612.24306v1', 'arxiv')), '2612.24306v1');
  assert.equal(sourceRefOf(from('PMC7668744')), 'PMC7668744');
});

test('the name of an uploaded file is not shown', () => {
  assert.equal(sourceLine(from('main.pdf')), 'PDF');
  assert.equal(sourceLine(from('draft.docx')), 'Word document');
  assert.equal(sourceLine(from('2612.24306v1', 'arxiv')), 'arXiv 2612.24306v1');
  assert.equal(sourceLine(from('PMC7668744')), 'PMC7668744');
});

test('a long title is cut after a whole word', () => {
  const long = paperSlug('Molecular Modeling of Surfactant Interaction on Phospholipid Bilayers Mimicking Corneal Epithelium and Tear Film');
  assert.equal(long, 'molecular-modeling-of-surfactant-interaction-on-phospholipid-bilayers-mimicking-corneal-epithelium');
  assert.equal(paperSlug('x'.repeat(150)).length, 100);
  assert.equal(paperSlug('膜'), 'paper');
});

test('a PDF without a title on its first page gets the one in the file, or its opening words', () => {
  const texts = ['Abstract', 'We study how small lipids move through a membrane, and why some of them stop halfway across it.'];
  assert.equal(titleWithoutHeading(' How lipids  cross membranes ', texts), 'How lipids cross membranes');
  const opening = 'We study how small lipids move through a membrane, and why some…';
  for (const useless of [undefined, '', 'main.pdf', 'Microsoft Word - final draft of paper.docx', 'untitled', 'doi:10.1016/j.bpj', 'BPJ 11873']) {
    assert.equal(titleWithoutHeading(useless, texts), opening, String(useless));
  }
  assert.equal(titleWithoutHeading('', ['Abstract']), 'Abstract');
  assert.equal(titleWithoutHeading('', []), '');
});
