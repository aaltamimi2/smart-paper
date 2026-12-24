import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinAccents } from '../../src/lib/reading/accents.ts';
import { outline, signOfShape } from '../../src/lib/reading/glyphShapes.ts';
import { readPageItems } from '../../src/lib/reading/pdfItems.ts';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import type { PdfGraphic, PdfPageText, PdfTextItem } from '../../src/lib/reading/pdfLines.ts';

/* Pages laid out the way journals do, made up here: no text of a real paper is stored. */

const item = (str: string, x: number, y: number, size = 10, font = 'Body-Regular'): PdfTextItem => ({ str, x, y, width: str.length * size * 0.45, size, font, rotated: false });
const page = (items: PdfTextItem[], pageNumber = 1, graphics: PdfGraphic[] = []): PdfPageText => ({ pageNumber, width: 612, height: 792, items, graphics });
const column = (text: string[], x: number, y: number, size = 10) => text.map((t, i) => item(t, x, y - i * size * 1.2, size));
const long = 'the sample was held in water until every part of it had settled and the reading was steady again in';
const body = (lines: number, x = 60, y = 700, chars = 98) => column(Array.from({ length: lines }, (_, i) => (i === lines - 1 ? 'the glass by noon.' : long.slice(0, chars))), x, y);
const image = (x0: number, y0: number, x1: number, y1: number): PdfGraphic => ({ x0, y0, x1, y1, image: true });
const rule = (y: number, x0 = 60, x1 = 500): PdfGraphic => ({ x0, y0: y, x1, y1: y, image: false });
const of = (doc: ReturnType<typeof readPdfLayout>, kind: string) => doc.blocks.filter((b) => b.kind === kind);

test('a caption whose label stands on its own line belongs to the picture above it', () => {
  const doc = readPdfLayout([page(body(40)), page([item('FIG. 1.', 60, 420, 9, 'Body-Bold'), ...column(['Slow drops on glass, as seen from above.', 'The bar is one meter long.'], 60, 408, 9), ...body(20, 60, 340)], 2, [image(60, 440, 400, 690)])]);
  const [figure] = of(doc, 'figure');
  assert.equal(figure.label, 'Figure 1');
  assert.match(figure.text, /Slow drops on glass.*one meter long\.$/);
  assert.ok(figure.box && figure.box[3] > 0.25, 'the picture is shown');
});

test('the journal\'s name and its side column are no part of the paper', () => {
  const doc = readPdfLayout([page([
    item('Slow Water', 60, 740, 30, 'Name-Regular'),
    item('How Drops of Honey Settle in Warm Water', 180, 690, 18, 'Body-Bold'),
    item('Ada Example and Bo Sample', 180, 660, 11),
    ...['Received: 1 May', 'Accepted: 3 May', 'Copyright: the', 'authors, under', 'a free licence'].map((t, i) => item(t, 50, 600 - i * 10, 8)),
    item('Abstract', 180, 620, 11, 'Body-Bold'),
    ...column([...Array.from({ length: 9 }, () => long.slice(0, 80)), 'the end of it.'], 180, 604),
    ...body(25, 60, 440),
  ]), page(body(40), 2), page(body(40), 3)]);
  assert.equal(doc.title, 'How Drops of Honey Settle in Warm Water');
  assert.ok(!doc.blocks.some((b) => /licence|Received/.test(b.text)));
  assert.match(of(doc, 'prose')[0].text, /^the sample was held.*the end of it\.$/);
});

test('a title that shares its line with the paragraph is a heading of its own', () => {
  const part = (title: string, y: number) => [item(title, 60, y, 10, 'Body-Bold'), item(long.replace('the', 'The').slice(0, 60), 60 + title.length * 4.5 + 6, y), ...column([long.slice(0, 98), long.slice(0, 98), 'the glass by noon.'], 60, y - 12)];
  const doc = readPdfLayout([page([...body(12), ...part('Drop preparation.', 540), ...part('Time keeping.', 480), ...part('Glass cleaning.', 420)])]);
  assert.deepEqual(of(doc, 'heading').map((b) => b.text.replace(/\.$/, '')), ['Drop preparation', 'Time keeping', 'Glass cleaning']);
  assert.ok(of(doc, 'prose').some((b) => /^The sample was held/.test(b.text)));
});

test('a picture beside its caption is found', () => {
  const doc = readPdfLayout([page([...column(['Figure 3. Slow drops on glass,', 'as seen from above. The bar', 'is one meter long, and each', 'drop took a day to settle.', 'The glass was cleaned with', 'warm water before the first', 'of the drops was set down.'], 380, 690, 9), ...body(28, 60, 440)], 1, [image(60, 500, 360, 700)])]);
  const [figure] = of(doc, 'figure');
  assert.equal(figure.label, 'Figure 3');
  assert.ok(figure.box && figure.box[2] > 0.45 && figure.box[3] > 0.2);
});

test('a table is shown from its heads to its last row', () => {
  const rows = [['Sample', 'Mass', 'Time'], ['water', '1.20', '14'], ['oil', '0.90', '61'], ['honey', '1.42', '99']];
  const table = rows.flatMap((r, i) => r.map((c, j) => item(c, 70 + j * 140, 560 - i * 14, 9)));
  const doc = readPdfLayout([page([item('Table 1. Drops and their times.', 60, 590, 9), ...table, ...body(30, 60, 470)], 1, [rule(574), rule(554), rule(510)])]);
  const [found] = of(doc, 'table');
  assert.equal(found.label, 'Table 1');
  assert.ok(!of(doc, 'prose').some((b) => /honey/.test(b.text)), 'cells are not read as prose');
  const [, top, , bottom] = [found.box![0], found.box![1], found.box![2], found.box![1] + found.box![3]];
  assert.ok(top * 792 < 792 - 566 && bottom * 792 > 792 - 518, 'heads and last row are inside the picture');
});

test('Roman numerals number the sections, and the list of references is found', () => {
  const doc = readPdfLayout([
    page([item('II. SLOW DROPS', 60, 720, 10, 'Body-Bold'), ...body(20, 60, 700), item('III. RESULTS', 60, 440, 10, 'Body-Bold'), ...body(25, 60, 420)]),
    page([
      ...body(6, 60, 720), item('REFERENCES', 60, 630, 10, 'Body-Bold'),
      ...Array.from({ length: 12 }, (_, i) => item(`[${i + 1}] A. Example and B. Sample, J. Slow Water ${i + 3}, 1${i + 10} (19${70 + i}).`, 60, 610 - i * 14, 9)),
    ], 2),
  ]);
  assert.deepEqual(of(doc, 'heading').slice(0, 2).map((b) => b.text), ['II. SLOW DROPS', 'III. RESULTS']);
  assert.equal(doc.references.length, 12);
  assert.ok(!doc.blocks.some((b) => /Slow Water 5/.test(b.text)), 'references are not read aloud');
});

test('a sign without a name is read from its outline', () => {
  const box = (x0: number, y0: number, x1: number, y1: number): [number, number, number, number] => [x0, y0, x1, y1];
  assert.equal(signOfShape({ parts: [box(0.08, 0.23, 0.69, 0.27)], advance: 0.78 }), '−');
  assert.equal(signOfShape({ parts: [box(0.17, 0.03, 0.61, 0.47)], advance: 0.78 }), '×');
  assert.equal(signOfShape({ parts: [box(0.06, 0, 0.72, 0.66)], advance: 0.78 }), '±');
  assert.equal(signOfShape({ parts: [box(0.06, 0.13, 0.72, 0.17), box(0.06, 0.33, 0.72, 0.37)], advance: 0.78 }), '=');
  assert.equal(signOfShape({ parts: [], advance: 0.5 }), null);
  assert.deepEqual(outline('M0.1 0.2L0.3 0.2L0.3 0.5Z'), [[0.1, 0.2, 0.3, 0.5]]);
});

test('words that a cut-out figure keeps out of sight are not read', async () => {
  const names = ['save', 'restore', 'transform', 'beginText', 'endText', 'setTextMatrix', 'moveText', 'setLeadingMoveText', 'setLeading', 'nextLine', 'setFont', 'setCharSpacing', 'setWordSpacing', 'setHScale', 'showText', 'clip', 'eoClip', 'endPath', 'constructPath', 'rectangle', 'stroke', 'closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke', 'paintFormXObjectBegin', 'paintFormXObjectEnd', 'paintImageXObject', 'moveTo', 'lineTo', 'curveTo', 'curveTo2', 'curveTo3', 'closePath'];
  const OPS = Object.fromEntries(names.map((n, i) => [n, i + 1]));
  const steps: [string, unknown[]][] = [];
  const write = (x: number, y: number, s: string) => steps.push(['beginText', []], ['setFont', ['F1', 10]], ['setTextMatrix', [1, 0, 0, 1, x, y]], ['showText', [[...s].map((c) => ({ unicode: c, fontChar: c, width: 450, isSpace: c === ' ' }))]], ['endText', []]);
  steps.push(['save', []], ['constructPath', [[OPS.rectangle], [100, 300, 200, 200], [100, 300, 300, 500]]], ['clip', []], ['endPath', []]);
  write(120, 400, 'axis');
  write(120, 650, 'cut away');
  steps.push(['restore', []]);
  write(60, 200, 'Prose below.');
  const text = [['axis', 120, 400], ['cut away', 120, 650], ['Prose below.', 60, 200]] as const;
  const sheet = {
    pageNumber: 1,
    view: [0, 0, 612, 792],
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({ items: text.map(([str, x, y]) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 4.5, height: 10, fontName: 'F1', hasEOL: false })), styles: { F1: { fontFamily: 'serif' } } }),
    getOperatorList: async () => ({ fnArray: steps.map(([n]) => OPS[n]), argsArray: steps.map(([, a]) => a) }),
    commonObjs: { get: () => ({ name: 'ABCDEF+Body-Regular' }), has: () => true },
    objs: { get: () => null, has: () => false },
  };
  const read = await readPageItems(sheet as unknown as Parameters<typeof readPageItems>[0], OPS);
  assert.deepEqual(read.items.map((it) => it.str), ['axis', 'Prose below.']);
});

test('a box beside the abstract is read before it, and never between its lines', () => {
  const box = ['SIGNIFICANCE', 'Drops are everywhere, and yet', 'nobody knew how slowly they', 'come to rest on a warm glass.', 'We show what holds them back', 'and how to set them free.'];
  const doc = readPdfLayout([page([
    item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'),
    item('Ada Example^a, Bo C. Sample^b, and Cy de Test'.replace(/\^./g, ''), 60, 715, 7.5),
    ...column([...Array.from({ length: 11 }, () => `the ${long}`.slice(0, 70)), 'the end of it.'], 60, 680),
    ...column(box, 410, 670, 8),
    ...body(30, 60, 500),
  ], 1, [{ x0: 402, y0: 600, x1: 560, y1: 690, image: false }]), page(body(40), 2)]);
  assert.equal(doc.authors, 'Ada Example, Bo C. Sample, and Cy de Test');
  const texts = of(doc, 'prose').map((b) => b.text);
  assert.match(texts.find((t) => /everywhere/.test(t)) ?? '', /set them free\.$/);
  assert.ok(texts.some((t) => /the end of it\.$/.test(t) && !/Drops|warm glass/.test(t)));
});

test('the short last line of a wide paragraph stays above the two columns', () => {
  const half = (x: number) => column(Array.from({ length: 24 }, () => long.slice(0, 52)), x, 520);
  const doc = readPdfLayout([page([
    item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'),
    item('Abstract', 60, 660, 10, 'Body-Bold'),
    ...column([long.slice(0, 98).padEnd(110, ' glass'), long.slice(0, 98).padEnd(110, ' glass'), 'come to rest.'], 60, 646, 9).map((it) => ({ ...it, font: 'Small-Regular' })),
    ...half(60), ...half(320),
  ]), page([...half(60), ...half(320)], 2)]);
  assert.match(of(doc, 'prose')[0].text, /come to rest\.$/);
});

test('letters and their accents are put together', () => {
  assert.equal(joinAccents('Marcus Mu¨ ller, Go´ra, Gonza´lez and Presse´'), 'Marcus Müller, Góra, González and Pressé');
  assert.equal(joinAccents('J¨ulicher, Mart´ınez, Gr¨uneis, Bucˇar'), 'Jülicher, Martínez, Grüneis, Bučar');
  assert.equal(joinAccents('the authors´ work at t´'), 'the authors´ work at t´');
});

test('marks after an author\'s name are no equation, and an indented abstract keeps its first and last line', () => {
  const doc = readPdfLayout([page([
    item('How Drops of Honey Settle in Warm Water', 90, 690, 17, 'Body-Bold'),
    item('Ada Example', 110, 650, 12), item('1', 175, 654, 8), item('Bo Sample', 220, 650, 12), item('1', 270, 654, 8), item(',', 274, 654, 8, 'Math-Italic8'), item('†', 277, 654, 8, 'MathSymbols8'), item(',', 281, 654, 8, 'Math-Italic8'), item('‡', 284, 654, 8, 'MathSymbols8'),
    item('Abstract', 270, 625, 10, 'Body-Bold'),
    item(`The drops of honey are new, and ${long.slice(0, 50)}`, 115, 611), ...column([...Array.from({ length: 12 }, () => long.slice(0, 85)), 'as the glass was taken away.'], 100, 599),
    item('(a) Drops', 90, 430, 9, 'Label-Bold'),
    ...column(['Figure 1: Slow drops on glass, as seen from above, in the light of a lamp that was set beside it for a day.', 'The bar is one meter long.'], 72, 240),
  ], 1, [image(75, 260, 500, 460)]), page(column(Array.from({ length: 40 }, () => long.slice(0, 88)), 72, 700, 11), 2), page(column(Array.from({ length: 40 }, () => long.slice(0, 88)), 72, 700, 11), 3)]);
  assert.equal(doc.authors, 'Ada Example, Bo Sample');
  assert.equal(of(doc, 'heading')[0]?.text, 'Abstract');
  assert.match(of(doc, 'prose')[0].text, /^The drops of honey are new.*as the glass was taken away\.$/);
});
