import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasMath, proseToHtml } from './prose.ts';

test('formulas are handed to the drawing function, and everything else is escaped', () => {
  const html = proseToHtml('Is <b> $O(n^2)$ or $x < y$ faster?^12', (tex) => `[${tex}]`);
  assert.equal(html, 'Is &lt;b&gt; [O(n^2)] or [x < y] faster?<sup>12</sup>');
});

test('without a drawing function a formula shows as escaped LaTeX', () => {
  assert.equal(proseToHtml('Is $x < y$ so?'), 'Is x &lt; y so?');
});

test('a lone dollar sign is not a formula', () => {
  assert.equal(hasMath('It costs $5 a day'), false);
  assert.equal(hasMath('An $O(n)$ method'), true);
  assert.equal(proseToHtml('It costs $5 a day'), 'It costs $5 a day');
  assert.equal(proseToHtml('It costs ＄5 a day'), 'It costs $5 a day');
});
