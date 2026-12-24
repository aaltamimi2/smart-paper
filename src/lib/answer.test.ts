import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExchangeSource } from '../types/paper.ts';
import { answerAsText, readAnswer, splitPictures, withoutPictures } from './answer.ts';

const source = (key: string): ExchangeSource => ({ key, kind: 'passage', paperId: 'p', title: key, label: '' });

test('sources are numbered in the order they are cited, and unknown ones are left out', () => {
  const { blocks, cited } = readAnswer('First [S9]. Second [S2, S9]; see Figure S2 [S77].', [source('S2'), source('S9')]);
  assert.deepEqual(cited.map((s) => [s.key, s.number]), [['S9', 1], ['S2', 2]]);
  assert.equal(blocks.length, 1);
  const parts = blocks[0].kind === 'paragraph' ? blocks[0].parts : [];
  assert.ok(parts.some((p) => p.kind === 'text' && p.text.includes('Figure S2')));
});

test('lists, bold words, headings and every way to write mathematics are read', () => {
  const { blocks } = readAnswer('## Result\n- **One** \\(a_1\\)\n- Two $$b$$\n1. Three');
  assert.deepEqual(blocks.map((b) => b.kind), ['paragraph', 'list', 'list']);
  assert.deepEqual(blocks[1], {
    kind: 'list',
    ordered: false,
    items: [
      [{ kind: 'bold', text: 'One' }, { kind: 'text', text: ' $a_1$' }],
      [{ kind: 'text', text: 'Two $b$' }],
    ],
  });
});

test('tables and code are read, and a bar in a formula or in code does not end a cell', () => {
  const { blocks } = readAnswer('Costs:\n| Layer | Cost |\n|---|:-:|\n| `a|b` | $|x|$ [S1] |\n| Recurrent |\nThe end.', [source('S1')]);
  assert.deepEqual(blocks.map((b) => b.kind), ['paragraph', 'table', 'paragraph']);
  const table = blocks[1];
  assert(table.kind === 'table');
  assert.deepEqual(table.head, [[{ kind: 'text', text: 'Layer' }], [{ kind: 'text', text: 'Cost' }]]);
  assert.deepEqual(table.rows[0][0], [{ kind: 'code', text: 'a|b' }]);
  assert.deepEqual(table.rows[0][1].map((p) => p.kind), ['text', 'cite']);
  assert.deepEqual(table.rows[1], [[{ kind: 'text', text: 'Recurrent' }], []]);
});

test('an answer to paste elsewhere has its formulas, and its sources with links that work for everyone', () => {
  const text = answerAsText('It **falls** as $n^2$ [S7]. Others agree [S2, S7]. Nobody knows [S99].', [
    source('S2'),
    { ...source('S7'), title: 'On errors', label: 'Results.' },
  ], [{ id: 'p', sourceType: 'arxiv', sourceRef: '2607.26056' }]);
  assert.equal(text, [
    'It **falls** as $n^2$ [1]. Others agree [2, 1]. Nobody knows.',
    '',
    'Sources:',
    '[1] On errors, Results, https://arxiv.org/abs/2607.26056',
    '[2] S2, https://arxiv.org/abs/2607.26056',
  ].join('\n'));
  assert.equal(answerAsText('Plain.'), 'Plain.');
});

test('pictures stand by themselves, and are named with their link where none can be shown', () => {
  const answer = 'Two rings.\n\n![fengycin](structure:CHEBI:29583)\n\n![Figure 1](figure:4)';
  assert.deepEqual(readAnswer(answer).blocks.slice(1), [
    { kind: 'picture', of: 'structure', name: 'fengycin', ref: 'CHEBI:29583' },
    { kind: 'picture', of: 'figure', name: 'Figure 1', at: 4 },
  ]);
  assert.equal(splitPictures(answer).words, 'Two rings.');
  assert.equal(
    withoutPictures(answer, (words, url) => `[${words}](${url})`),
    'Two rings.\n\n[Structure of fengycin](https://www.ebi.ac.uk/chebi/CHEBI:29583)\n\n(Figure 1)'
  );
  // Nothing else is taken for a picture
  assert.equal(readAnswer('![x](https://example.com/x.png)').blocks[0].kind, 'paragraph');
});
