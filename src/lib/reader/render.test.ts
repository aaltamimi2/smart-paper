import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textHtml } from './render.ts';

/** What a reader sees, without KaTeX's hidden copy for screen readers. Spaces are left out, since KaTeX adds its own. */
const seen = (html: string) =>
  html
    .replace(/<span class="katex-mathml">.*?<\/math><\/span>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/[\u200b\s]+/g, '');

test('brackets and punctuation stay with the formula they touch, once and in order', () => {
  const html = textHtml('a shared rotation ($R_T=R$); then $x$, "$y$" and (see $z$).');
  assert.equal(seen(html), 'asharedrotation(RT=R);thenx,&quot;y&quot;and(seez).');
  assert.match(html, /<span class="base"><span class="rd-glued">\(<\/span>/);
  assert.match(html, /<span class="rd-glued">\);<\/span><\/span><\/span><\/span> then/);
});

test('words next to a formula are left where they are', () => {
  const html = textHtml('the $k$-th of $n$ items');
  assert.equal(seen(html), 'thek-thofnitems');
  assert.doesNotMatch(html, /rd-glued/);
});
