import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasMath, proseToHtml } from './prose.ts';

test('a formula shows as its source, and everything is escaped', () => {
  assert.equal(proseToHtml('Is <b> $O(n^2)$ or $x < y$ faster?^12'), 'Is &lt;b&gt; O(n^2) or x &lt; y faster?<sup>12</sup>');
});

test('a lone dollar sign is not a formula', () => {
  assert.equal(hasMath('It costs $5 a day'), false);
  assert.equal(hasMath('An $O(n)$ method'), true);
  assert.equal(proseToHtml('It costs $5 a day'), 'It costs $5 a day');
  assert.equal(proseToHtml('It costs ＄5 a day'), 'It costs $5 a day');
});
