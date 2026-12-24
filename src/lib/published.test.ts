import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { doisIn, doisOf, formatPublished, isSameTitle, publishedOf } from './published.ts';

test('an arXiv number gives the month until the day is known', () => {
  const on = (sourceRef: string, publishedOn?: string) => publishedOf({ sourceType: 'arxiv', sourceRef, publishedOn });
  assert.equal(on('2612.22573v2'), '2026-12');
  assert.equal(on('2612.22573v2', '2026-12-14'), '2026-12-14');
  assert.equal(on('0704.0001'), '2007-04');
  assert.equal(on('hep-th/9901001'), '1999-01');
  assert.equal(on('math.GT/0309136v1'), '2003-09');
  assert.equal(on('2613.00001'), undefined);
  assert.equal(publishedOf({ sourceType: 'pdf', sourceRef: '2612.22573.pdf' }), undefined);
  assert.equal(publishedOf({ sourceType: 'pdf', sourceRef: 'a.pdf', publishedOn: '' }), undefined);
});

test('a date is shown as exactly as it is known', () => {
  assert.deepEqual(['2026-12-14', '2022-05', '1998'].map(formatPublished), ['Dec 14, 2026', 'May 2022', '1998']);
});

test('DOIs are found without what stands around them', () => {
  assert.deepEqual(doisIn('See https://doi.org/10.1016/j.bpj.2022.04.006. Also (10.1021/ACS.jctc.6c00863), and 10.1021/acs.jctc.6c00863.'), [
    '10.1016/j.bpj.2022.04.006',
    '10.1021/acs.jctc.6c00863',
  ]);
  assert.deepEqual(doisIn('10.1016/s0006-3495(01)75690-1'), ['10.1016/s0006-3495(01)75690-1']);
  const segments = [{ displayText: 'Supporting Information at https://pubs.acs.org/doi/10.1021/acs.jctc.6c00863.' }];
  const unread = [{ kind: 'reference', text: 'A. Author, 10.1000/another' }];
  assert.deepEqual(doisOf({ segments, unread } as unknown as PaperDocument), ['10.1021/acs.jctc.6c00863']);
});

test('only the same paper has the same title', () => {
  const title = 'Effects of cholesterol on the mechanism of fengycin, a biofungicide';
  assert.ok(isSameTitle(title, 'Effects of Cholesterol on the Mechanism of Fengycin, a Biofungicide'));
  assert.ok(isSameTitle(title, 'Effects of cholesterol on the mechanism of fengycin'));
  assert.ok(!isSameTitle(title, 'Mechanism of action of fengycin on lipid membranes'));
  assert.ok(!isSameTitle(title, ''));
  assert.ok(!isSameTitle('Membranes', 'Lipid membranes'));
});
