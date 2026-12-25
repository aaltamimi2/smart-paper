import test from 'node:test';
import assert from 'node:assert/strict';
import { assignPages, cleanTex, findArxivId, htmlLooksComplete, parseArxivHtml } from '../../src/lib/reading/arxivHtml.ts';
import type { ReadingBlock, ReadingDocument } from '../../src/lib/reading/blocks.ts';
import type { PdfPageText, PdfTextItem } from '../../src/lib/reading/pdfLines.ts';

/* A DOM just large enough for the reader, so these tests need no package. Tags must be balanced. */

class FakeNode {
  nodeType: number;
  tagName: string;
  attributes: Record<string, string>;
  text: string;
  childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  constructor(nodeType: number, tagName: string, attributes: Record<string, string>, text: string) {
    this.nodeType = nodeType;
    this.tagName = tagName;
    this.attributes = attributes;
    this.text = text;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.text : this.childNodes.map((c) => c.textContent).join('');
  }
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');

function fakeParse(html: string): Document {
  const root = new FakeNode(1, 'HTML', {}, '');
  let at = root;
  const add = (n: FakeNode) => {
    n.parentNode = at;
    at.childNodes.push(n);
    return n;
  };
  for (const [piece] of html.matchAll(/<[^>]+>|[^<]+/g)) {
    if (piece.startsWith('</')) at = at.parentNode as FakeNode;
    else if (piece.startsWith('<')) {
      const name = (piece.match(/^<([a-z0-9]+)/) as RegExpMatchArray)[1];
      const attributes = Object.fromEntries([...piece.matchAll(/([a-z]+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));
      const n = add(new FakeNode(1, name.toUpperCase(), attributes, ''));
      if (!['br', 'img'].includes(name)) at = n;
    } else add(new FakeNode(3, '', {}, decode(piece)));
  }
  assert.equal(at, root, 'the test snippet has unbalanced tags');
  return { documentElement: root } as unknown as Document;
}

const read = (body: string) => parseArxivHtml(`<body><article class="ltx_document">${body}</article></body>`, fakeParse);
const para = (inner: string) => `<div class="ltx_para"><p class="ltx_p">${inner}</p></div>`;
const math = (tex: string) => `<math alttext="${tex}"><mi>x</mi></math>`;
const note = (mark: string, inner: string) =>
  `<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">${mark}</sup><span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">${mark}</sup><span class="ltx_tag ltx_tag_note">${mark}</span>${inner}</span></span></span>`;
const row = (cells: string[], number = '', span = 1) =>
  `<tr class="ltx_equation ltx_eqn_row"><td class="ltx_eqn_cell ltx_eqn_center_padleft"></td>${cells.map((c) => `<td class="ltx_eqn_cell">${c && math(c)}</td>`).join('')}` +
  `${number && `<td class="ltx_eqn_cell ltx_eqn_eqno" rowspan="${span}"><span class="ltx_tag ltx_tag_equation">(${number})</span></td>`}</tr>`;
const group = (...rows: string[]) => `<div class="ltx_para"><table class="ltx_equationgroup ltx_eqn_table"><tbody>${rows.join('')}</tbody></table></div>`;
const figure = (id: string, label: string, caption: string, kind = 'figure', inside = 'axis label') =>
  `<figure id="${id}" class="ltx_${kind}"><span class="ltx_text">${inside}</span><figcaption class="ltx_caption"><span class="ltx_tag">${label}: </span>${caption}</figcaption></figure>`;
const show = (d: ReadingDocument) => d.blocks.map((b) => `${b.kind}${b.label ? ` [${b.label}]` : ''}: ${b.text}`);

test('title, author names and headings', () => {
  const d = read(
    `<h1 class="ltx_title ltx_title_document">On<br>Widgets</h1>
     <div class="ltx_authors"><span class="ltx_creator"><span class="ltx_personname">Ada B. Lee<sup class="ltx_sup">*</sup></span>
       <span class="ltx_note ltx_role_thanks"><sup class="ltx_note_mark">†</sup><span class="ltx_note_content"><sup class="ltx_note_mark">†</sup><span class="ltx_note_type">thanks: </span>Work done while visiting the lab.</span></span>
       <span class="ltx_contact ltx_role_affiliation">Some University</span></span>
       <span class="ltx_creator"><span class="ltx_personname">Bo Chen</span></span></div>
     <div class="ltx_abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6><p class="ltx_p">We study widgets.</p></div>
     <section class="ltx_section"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag">3 </span>Method</h2>
       <section class="ltx_subsection"><h3 class="ltx_title ltx_title_subsection"><span class="ltx_tag">3.2 </span>Attention</h3>${para('Text.')}</section></section>`
  );
  assert.equal(d.title, 'On Widgets');
  assert.equal(d.authors, 'Ada B. Lee, Bo Chen');
  assert.deepEqual(show(d), ['heading: Abstract', 'prose: We study widgets.', 'footnote [†]: Work done while visiting the lab.', 'heading: 3 Method', 'heading: 3.2 Attention', 'prose: Text.']);
  assert.deepEqual(d.blocks.filter((b) => b.kind === 'heading').map((b) => b.level), [1, 1, 2]);
  assert.equal(d.audit.unaccounted, 0);
});

test('a note inside the title is no part of it, and links are no authors', () => {
  const d = read(
    `<h1 class="ltx_title ltx_title_document">On Widgets<span class="ltx_note ltx_role_pubnotes ltx_pubnotes"><span class="ltx_note_type">Thanks: </span>A. Lee is with the lab.</span></h1>
     <div class="ltx_authors"><span class="ltx_creator"><span class="ltx_personname">Ada B. Lee</span></span>
       <span class="ltx_creator"><span class="ltx_personname">Member, IEEE</span></span></div>
     <section class="ltx_section"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag">1 </span>Method</h2>${para('Text.')}</section>`
  );
  assert.equal(d.title, 'On Widgets');
  assert.equal(d.authors, 'Ada B. Lee');
});

test('inline maths, citations, raised numbers and dollars', () => {
  const d = read(para(`The size ${math('\\displaystyle d_{k}')} is 10<sup class="ltx_sup">-5</sup> of $3, see <cite class="ltx_cite">[<a href="#b5" class="ltx_ref">5</a>, <a href="#b2" class="ltx_ref">2</a>]</cite> and <cite class="ltx_cite">(<a class="ltx_ref">Lee et al.,</a>, <a class="ltx_ref">2017</a>)</cite>.`));
  assert.deepEqual(show(d), ['prose: The size $d_{k}$ is $10^{-5}$ of ＄3, see [5, 2] and (Lee et al., 2017).']);
});

test('a footnote follows its paragraph, also when an equation cuts the paragraph in two', () => {
  const d = read(
    `<div class="ltx_para"><p class="ltx_p">We define${note('1', 'Up to a constant.')}</p>
     <table class="ltx_equation ltx_eqn_table"><tbody>${row(['a=b'], '3')}</tbody></table><p class="ltx_p">where a is new.</p></div>${para('Next.')}`
  );
  assert.deepEqual(show(d), ['prose: We define', 'equation [Equation (3)]: a=b', 'prose: where a is new.', 'footnote [1]: Up to a constant.', 'prose: Next.']);
  assert.equal(d.audit.unaccounted, 0);
});

test('equation groups give one block for each number', () => {
  const tex = (html: string) => read(html).blocks.map((b) => [b.label, b.tex]);
  assert.deepEqual(tex(group(row(['a', '=b'], '1'), row(['c', '=d'], '2'))), [['Equation (1)', 'a =b'], ['Equation (2)', 'c =d']]);
  // A derivation whose last line carries the number
  assert.deepEqual(tex(group(row(['a', '=b']), row(['', '=c'], '4'))), [['Equation (4)', '\\begin{aligned}a&=b\\\\ &=c\\end{aligned}']]);
  // No numbers at all
  assert.deepEqual(tex(group(row(['x=1']), row(['y=2']))), [['Equation', '\\begin{aligned}&x=1\\\\ &y=2\\end{aligned}']]);
  // One number beside three rows
  assert.deepEqual(tex(group(row(['a=1'], '7', 2), row(['b=2']))), [['Equation (7)', '\\begin{aligned}&a=1\\\\ &b=2\\end{aligned}']]);
});

test('lists, theorems and proofs keep their numbers', () => {
  const d = read(
    `<div class="ltx_para"><ul class="ltx_itemize"><li class="ltx_item"><span class="ltx_tag ltx_tag_item">•</span>${para('First.')}</li></ul>
     <ol class="ltx_enumerate"><li class="ltx_item"><span class="ltx_tag ltx_tag_item">2.</span>${para('Second.')}</li></ol></div>
     <div class="ltx_theorem"><h6 class="ltx_title ltx_runin ltx_title_theorem"><span class="ltx_tag">Theorem 1</span></h6><div class="ltx_para"><p class="ltx_p"><em class="ltx_emph">All is well.</em></p></div></div>`
  );
  assert.deepEqual(show(d), ['prose: • First.', 'prose: 2. Second.', 'prose: Theorem 1. All is well.']);
});

test('figures go after the paragraph that first mentions them, and their insides are not read', () => {
  const d = read(
    figure('F1', 'Figure 1', 'A curve.') +
      para('Nothing here.') +
      para('See Figure <a href="#F1" class="ltx_ref">1</a> now.') +
      para('Later text.') +
      figure('T1', 'Table 1', 'Some numbers.', 'table', '1 2 3')
  );
  assert.deepEqual(show(d), ['prose: Nothing here.', 'prose: See Figure 1 now.', 'figure [Figure 1]: Figure 1: A curve.', 'prose: Later text.', 'table [Table 1]: Table 1: Some numbers.']);
  assert.equal(d.audit.leftOut['inside figures and tables'], 5);
  assert.equal(d.audit.unaccounted, 0);
});

test('a paragraph cut in two by a wrapped figure is joined again', () => {
  const d = read(para('See Table 1 for the') + figure('T1', 'Table 1', 'Numbers.', 'table') + para('middle method.'));
  assert.deepEqual(show(d), ['prose: See Table 1 for the middle method.', 'table [Table 1]: Table 1: Numbers.']);
});

test('references are left out, acknowledgements are marked, conversion errors are dropped', () => {
  const d = read(
    `<section class="ltx_section"><h2 class="ltx_title ltx_title_section">Acknowledgements</h2>${para('We thank Bo.<span class="ltx_ERROR">\\oops</span>')}</section>
     <section class="ltx_bibliography"><h2 class="ltx_title ltx_title_bibliography">References</h2><ul><li class="ltx_bibitem">Lee. Widgets.</li></ul></section>`
  );
  assert.deepEqual(d.blocks.map((b) => [b.text, b.isBackMatter]), [['Acknowledgements', true], ['We thank Bo.', true]]);
  assert.deepEqual(d.audit.leftOut, { 'conversion errors': 1, references: 3 });
  assert.equal(d.audit.unaccounted, 0);
});

test('a page that is not a paper gives an empty document', () => {
  assert.deepEqual(parseArxivHtml('<body><p>No HTML for this paper</p></body>', fakeParse).blocks, []);
});

test('a label in a formula does not turn the sign of the same name into a word', () => {
  const formula = (tex: string, name: string) => read(para(`<math alttext="${tex}"><mi>${name}</mi></math>`)).blocks[0].text;
  assert.equal(formula('E_{\\mathrm{int}}=\\int_{V}\\rho dV', 'int'), '$E_{\\mathrm{int}}=\\int_{V}\\rho dV$');
  assert.equal(formula('\\diag(x)', 'diag'), '$\\operatorname{diag}(x)$');
});

test('TeX is cleaned of what only LaTeX needs', () => {
  assert.equal(cleanTex('\\displaystyle a%\n+b\\label{eq:x}\\hbox{}'), 'a+b');
  assert.equal(cleanTex('\\alpha%\nx'), '\\alpha x');
  assert.equal(cleanTex('50\\%\\color[rgb]{1,0,0}'), '50\\%');
  assert.equal(cleanTex('\\textcolor{red}{x}+y'), 'x+y');
  assert.equal(cleanTex('0\\text{ if $x<1$ holds}'), '0\\text{ if }{x<1}\\text{ holds}');
  assert.equal(cleanTex('\\mathds{1}'), '\\mathbb{1}');
  assert.equal(cleanTex('z=$0.3$'), 'z=0.3');
  assert.equal(cleanTex('x\\hspace{0pt}{\\alpha}y'), 'x\\hspace{0pt}{\\alpha}y');
  assert.equal(cleanTex('\\scalebox{0.8}{x+y}\\resizebox{1cm}{2cm}{z}\\mathversion{bold}w'), '{x+y}{z}w');
});

const doc = (blocks: ReadingBlock[]): ReadingDocument => ({ title: '', authors: '', blocks, audit: { source: 'pdf', totalWords: 0, readWords: 0, leftOut: {}, unaccounted: 0 } });
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** Sentences of made-up words, all different */
const words = (from: number, n: number) => Array.from({ length: n }, (_, i) => `w${LETTERS[Math.floor((from + i) / 676) % 26]}${LETTERS[Math.floor((from + i) / 26) % 26]}${LETTERS[(from + i) % 26]}`).join(' ');

test('the HTML is trusted only when it holds the words of the PDF', () => {
  const pdf = doc([{ kind: 'prose', page: 1, text: words(0, 200) }]);
  assert.deepEqual(htmlLooksComplete(read(para(words(0, 200))), pdf), { ok: true, coverage: 1 });
  const half = htmlLooksComplete(read(para(words(0, 100))), pdf);
  assert.equal(half.ok, false);
  assert.equal(half.coverage, 0.5);
});

test('words that only the PDF has twice, or runs together, do not count against the HTML', () => {
  const html = read(para(words(0, 200)));
  const twice = doc([{ kind: 'prose', page: 1, text: words(0, 200) }, { kind: 'prose', page: 1, text: words(40, 60) }]);
  assert.equal(htmlLooksComplete(html, twice).ok, true);
  const cited = doc([{ kind: 'prose', page: 1, text: `${words(0, 200)} ${'(Example 1968; Sample et al. 2009) '.repeat(10)}` }]);
  assert.equal(htmlLooksComplete(html, cited).ok, true);
});

test('a page without a title is not named after a section, and starts at its abstract', () => {
  const d = parseArxivHtml(`<head><title>1 Introduction</title></head><body><article class="ltx_document">${para('Ada Example, Institute of Water')}<div class="ltx_abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6><p class="ltx_p">We hold a drop.</p></div><section class="ltx_section"><h2 class="ltx_title ltx_title_section">1 Introduction</h2>${para('Drops are slow.')}</section></article></body>`, fakeParse);
  assert.equal(d.title, '');
  assert.deepEqual(show(d), ['heading: Abstract', 'prose: We hold a drop.', 'heading: 1 Introduction', 'prose: Drops are slow.']);
});

test('pages and boxes come from the PDF', () => {
  const html = doc([
    { kind: 'prose', page: 1, text: words(0, 20) },
    { kind: 'equation', page: 1, text: 'a', tex: 'a', label: 'Equation' },
    { kind: 'prose', page: 1, text: words(20, 20) },
    { kind: 'equation', page: 1, text: 'b', tex: 'b', label: 'Equation (2)' },
    { kind: 'figure', page: 1, text: 'Figure 1: x', label: 'Figure 1' },
    { kind: 'prose', page: 1, text: 'and so' },
  ]);
  const pdf = doc([
    { kind: 'figure', page: 3, text: 'Figure 1: x', label: 'Figure 1', box: [0, 0, 1, 0.3] },
    { kind: 'prose', page: 1, text: words(0, 20) },
    { kind: 'equation', page: 1, text: 'a', label: 'Equation', box: [0.1, 0.5, 0.5, 0.1] },
    { kind: 'prose', page: 2, text: words(20, 20) },
    { kind: 'equation', page: 2, text: 'b', label: 'Equation (2)', box: [0.1, 0.7, 0.5, 0.1] },
  ]);
  const out = assignPages(html, pdf);
  assert.deepEqual(out.blocks.map((b) => b.page), [1, 1, 2, 2, 3, 2]);
  assert.deepEqual(out.blocks.map((b) => b.box?.[1]), [undefined, 0.5, undefined, 0.7, 0, undefined]);
  assert.equal(html.blocks[2].page, 1, 'the input is left as it was');
});

const item = (str: string, y: number, rotated = false): PdfTextItem => ({ str, x: 10, y, width: 100, size: 10, font: 'F', rotated });
const page = (pageNumber: number, items: PdfTextItem[]): PdfPageText => ({ pageNumber, width: 600, height: 800, items, graphics: [] });

test('the arXiv id comes from the stamp and never from a citation', () => {
  assert.equal(findArxivId([page(1, [item('arXiv:1706.03762v7 [cs.CL] 2 Aug 2023', 300, true)])]), '1706.03762v7');
  assert.equal(findArxivId([page(1, [item('arXiv:hep-th/9901001v2 4 Jan 1999', 300, true)])]), 'hep-th/9901001v2');
  assert.equal(findArxivId([page(1, [item('arXiv:2101.00001v1 [math.AG] 1 Jan 2021', 780)])]), '2101.00001v1');
  assert.equal(findArxivId([page(1, [item('J. Ba. Layer norm. arXiv:1607.06450, 2016.', 80), item('arXiv:1607.06450, 2016.', 60)])]), null);
  assert.equal(findArxivId([page(1, [item('Hello', 700)]), page(2, [item('arXiv:1607.06450v1 [stat.ML] 1 Jul 2016', 300, true)])]), null);
});
