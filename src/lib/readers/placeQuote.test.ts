import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../../types/paper.ts';
import { placeQuote } from './placeQuote.ts';

const prose = (displayText: string) => ({ type: 'prose', displayText, spokenText: displayText }) as PaperSegment;
const segments = [
  prose('We set $x = 2$ here. The bilayer is stable, even at 300 K.'),
  { type: 'equation', displayText: '', latex: 'E = mc^2', spokenText: 'E equals m c squared' } as PaperSegment,
  prose('Free energies were computed with umbrella sampling. They converge.'),
  { ...prose('Page 3 of 9 umbrella'), isBoilerplate: true } as PaperSegment,
];

test('a quote is found whatever the model did to its spaces, signs and capitals', () => {
  const found = placeQuote(segments, 0, '“the bilayer is stable even at 300K”');
  assert.deepEqual(found?.place, { from: [0, 4], to: [0, 11] });
  assert.equal(found?.quote, 'The bilayer is stable, even at 300 K.');
  assert.deepEqual(placeQuote(segments, 0, 'set x=2 here')?.place, { from: [0, 1], to: [0, 3] });
});

test('a quote with the wrong passage number is found where it stands', () => {
  assert.deepEqual(placeQuote(segments, 0, 'umbrella sampling')?.place, { from: [2, 5], to: [2, 6] });
});

test('one that is not in the paper goes to the start of its passage, or nowhere', () => {
  assert.equal(placeQuote(segments, 2, 'something else entirely')?.quote, 'Free energies were computed with umbrella sampling.');
  assert.deepEqual(placeQuote(segments, 1, 'E=mc^2')?.place, { from: [1, 0], to: [1, 0] });
  assert.equal(placeQuote(segments, 99, 'something else entirely'), null);
  assert.equal(placeQuote(segments, NaN, 'umbrella sampling'), null);
});
