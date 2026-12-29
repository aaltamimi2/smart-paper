import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mathmlToTex } from '../../src/lib/reading/mathmlToTex.ts';
import { authorsIn, markMath, markTypedTex, PARAGRAPH_ENDS, readArticle, readPlainText } from '../../src/lib/reading/webPage.ts';
import { parseHtml } from './support.ts';

const read = (html: string, more: Partial<Parameters<typeof readArticle>[1]> = {}) =>
  readArticle(parseHtml(html).documentElement, { title: 'Drops', authors: '', hasTexScript: false, references: [], ...more });
const texts = (html: string, more?: Parameters<typeof read>[1]) => read(html, more).doc.blocks.map((b) => `${b.kind}${b.level ?? ''}: ${b.tex ?? b.text}`);

test('headings, paragraphs, lists and quotes are read in order', () => {
  assert.deepEqual(
    texts('<div><h2>Why drops</h2><p>They are <em>round</em>, and\n cheap.</p><h4>Two kinds</h4><ol><li>Oil</li><li><p>Water</p><ul><li>salt</li></ul></li></ol><blockquote><p>Drops!</p></blockquote>So it is.</div>'),
    ['heading1: Why drops', 'prose: They are round, and cheap.', 'heading3: Two kinds', 'prose: 1. Oil', 'prose: 2. Water', 'prose: • salt', 'prose: Drops!', 'prose: So it is.']
  );
});

test('menus, buttons, films and code are left out, and poems are not', () => {
  assert.deepEqual(texts('<div><nav>Home</nav><button>Share</button><p>Text.</p><pre><code>drop()</code></pre><pre>Roses are red\nviolets are blue</pre><iframe>x</iframe></div>'), ['prose: Text.', 'prose: Roses are red violets are blue']);
});

test('two line breaks end a paragraph, and one does not', () => {
  assert.deepEqual(texts(`<div>One<br/>line.<br/><br/>Two.${PARAGRAPH_ENDS}Three.</div>`), ['prose: One line.', 'prose: Two.', 'prose: Three.']);
});

test('raised and lowered numbers keep their meaning, marks of notes go, and sources stay', () => {
  assert.deepEqual(texts('<p>H<sub>2</sub>O at 10<sup>-5</sup> M<sup><a href="#n1">1</a></sup> was seen.<sup><a href="#r3">[3]</a></sup> It costs $5 or $6.</p>'), ['prose: H₂O at $10^{-5}$ M was seen.[3] It costs ＄5 or ＄6.']);
});

test('formulas are found in every form that pages give them', () => {
  const tex = '<math data-mw="{&amp;quot;&amp;quot;}"><mi>x</mi></math>';
  assert.equal(markMath(parseHtml(tex).documentElement.childNodes[0], false).slice(1, -1), 'x');
  assert.equal(markMath(parseHtml('<math alttext="{\\displaystyle a^{2}}"><mi>a</mi></math>').documentElement.childNodes[0], false).slice(1, -1), 'a^{2}');
  assert.deepEqual(texts('<p>As \\(a_1\\) says, $$b = c$$ and so on.</p>'), ['prose: As $a_1$ says,', 'equation: b = c', 'prose: and so on.']);
  assert.deepEqual(texts('<p>With $x_1$ for $5 and $6.</p>', { hasTexScript: true }), ['prose: With $x_1$ for ＄5 and ＄6.']);
  assert.ok(markTypedTex('from $x_1$ on', false).includes('$x_1$'), 'without a script for it a dollar is a dollar');
  // On a line of its own, with its number in the next cell
  assert.deepEqual(read('<div><p>\\(E = mc^2\\)</p><p>(Eq.3)</p></div>').doc.blocks.map((b) => [b.kind, b.tex, b.label]), [['equation', 'E = mc^2', 'Equation (3)']]);
});

test('MathML without TeX is turned into it', () => {
  const tex = (inner: string) => mathmlToTex(parseHtml(`<math>${inner}</math>`).documentElement.childNodes[0]);
  assert.equal(tex('<mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow>'), 'E=mc^{2}');
  assert.equal(tex('<mfrac><mn>1</mn><msqrt><mi>x</mi></msqrt></mfrac>'), '\\frac{1}{\\sqrt{x}}');
  assert.equal(tex('<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><msub><mi>a</mi><mi>i</mi></msub>'), '\\sum_{i=1}^{n}a_{i}');
  assert.equal(tex('<mi>sin</mi><mo>\u2061</mo><mi>α</mi>'), '\\sin \\alpha');
});

test('a picture comes with its caption and number, and what belongs to the site stays out', () => {
  const { doc, pictures } = read(
    `<div><figure><img src="https://a.org/s.png" srcset="https://a.org/s.png 300w, https://a.org/m.png 1200w, https://a.org/l.png 4000w" alt="drop.png"/><figcaption>Fig. 2. A drop.</figcaption></figure>
     <img src="https://a.org/logo.png"/><img src="https://a.org/x.png" width="16" height="16"/><img src="data:image/gif;base64,xx"/><p>Text.</p><img src="https://a.org/b.png" alt="A second drop"/></div>`
  );
  assert.deepEqual(doc.blocks.map((b) => [b.kind, b.label, b.text]), [['figure', 'Figure 2', 'Fig. 2. A drop.'], ['prose', undefined, 'Text.'], ['figure', undefined, 'A second drop']]);
  const [first] = pictures.values();
  assert.deepEqual(first.kind === 'images' && first.images.map((i) => i.url), ['https://a.org/m.png']);
});

test('a table of data is kept as one, and a table that lays out the page is read', () => {
  const data = '<table><caption>Table 1. Drops</caption><tr><th>Kind</th><th>Size</th></tr><tr><td>Oil</td><td>3</td></tr><tr><td colspan="2">none</td></tr></table>';
  const { doc, pictures } = read(`<div>${data}</div>`);
  assert.deepEqual(doc.blocks.map((b) => [b.kind, b.label, b.text]), [['table', 'Table 1', 'Table 1. Drops']]);
  const [picture] = pictures.values();
  assert.ok(picture.kind === 'table' && picture.table.columns === 2 && picture.table.rows[0].isHeader && !picture.table.rows[1].isHeader);
  assert.deepEqual(texts('<table><tr><td>Menu</td><td><p>The text of an old page.</p></td></tr></table>'), ['prose: Menu', 'prose: The text of an old page.']);
});

test('a list under "References" is the reference list, and a heading without a text goes', () => {
  const { doc } = read('<div><h2>Drops</h2><p>Text.</p><h2>Share this</h2><h2>References</h2><ul><li>Lee, K. Drops. 2001.</li><li>Wu, M. Nets. 2002.</li></ul></div>');
  assert.deepEqual(doc.references, ['Lee, K. Drops. 2001.', 'Wu, M. Nets. 2002.']);
  assert.deepEqual(doc.blocks.map((b) => b.text), ['Text.']);
});

test('a byline gives the names in it', () => {
  assert.equal(authorsIn('By Ann Lee and Bo Wu | March 3, 2020'), 'Ann Lee, Bo Wu');
  assert.equal(authorsIn('Ann Lee'), 'Ann Lee');
  assert.equal(authorsIn('https://example.org/ann'), '');
});

test('a plain text has its paragraphs and chapters, and a book of Project Gutenberg no licence', () => {
  const book = 'The Project Gutenberg eBook of Drops\n\nTitle: Drops\n    of Oil\n\nAuthor: Ann Lee\n\n*** START OF THE PROJECT GUTENBERG EBOOK DROPS ***\n\nCHAPTER I\n\nIt was a dark\nand stormy night.\n\n*** END OF THE PROJECT GUTENBERG EBOOK DROPS ***\n\nLicence';
  const { title, authors, blocks } = readPlainText(book, 'pg1.txt');
  assert.deepEqual([title, authors], ['Drops of Oil', 'Ann Lee']);
  assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['heading', 'CHAPTER I'], ['prose', 'It was a dark and stormy night.']]);
  assert.equal(readPlainText('It is so.\n\nAnd so on.', 'my-notes.txt').title, 'my notes');
});
