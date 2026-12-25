import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinAccents } from '../../src/lib/reading/accents.ts';
import { outline, signOfShape } from '../../src/lib/reading/glyphShapes.ts';
import { readPageItems } from '../../src/lib/reading/pdfItems.ts';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import { type PdfGraphic, type PdfPageText, type PdfTextItem, toBox } from '../../src/lib/reading/pdfLines.ts';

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
  assert.equal(doc.authors, 'Ada Example, Bo C. Sample, Cy de Test');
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
  assert.equal(joinAccents('between 5 and 8 A˚. Next, 10 A˚, and (12 A˚)'), 'between 5 and 8 Å. Next, 10 Å, and (12 Å)');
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

test('a caption goes on past a formula that cuts its line into pieces', () => {
  const doc = readPdfLayout([page(body(40)), page([
    item('FIG. 2. Slow drops on glass at the start, and again when the glass was warm from a lamp that was set by', 60, 420),
item('it, first for', 60, 408), item('τ', 137, 408, 10, 'Math-Italic'), item('= 2 and then for', 160, 408), item('τ', 250, 408, 10, 'Math-Italic'), item('= 4, without a change in what was held in the cup by', 273, 408),
    item('the end of the day.', 60, 396),
    ...body(20, 60, 340),
  ], 2, [image(60, 440, 460, 690)])]);
  assert.match(of(doc, 'figure')[0].text, /held in the cup by the end of the day\.$/);
});

test('a figure continued on the next page keeps one caption', () => {
  const doc = readPdfLayout([page(body(40)), page([
    item('Figure 1.', 60, 90, 8, 'Body-Bold'), item('Slow drops on glass, as seen from above, in the light of a lamp that was set beside it and', 100, 90, 8), item('was left there for a day, so that the glass was as warm as the room when it was taken from the', 60, 80, 8),
  ], 2, [image(60, 110, 460, 690)]), page([
    item('Figure 1. continued', 60, 730, 8, 'Body-Bold'), item('table and put away.', 60, 720, 8),
    ...body(40, 60, 680),
  ], 3)]);
  assert.equal(of(doc, 'figure').length, 1);
  assert.match(of(doc, 'figure')[0].text, /when it was taken from the table and put away\.$/);
});

test('a caption goes on overleaf past a picture that has none', () => {
  const doc = readPdfLayout([page(body(40)), page([
    ...column([long, long, long], 60, 740),
    item('Figure 1.', 60, 90, 8, 'Body-Bold'), item('Slow drops on glass, as seen from above, in the light of a lamp that was set beside it and', 100, 90, 8), item('was left there for a day, so that the glass was as warm as the room when it was taken from the', 60, 80, 8),
  ], 2, [image(60, 110, 460, 380), image(60, 440, 460, 690)]), page([
    item('Figure 1. continued', 60, 730, 8, 'Body-Bold'), item('table and put away.', 60, 720, 8),
    ...body(40, 60, 680),
  ], 3)]);
  assert.match(of(doc, 'figure').find((f) => f.label === 'Figure 1')!.text, /when it was taken from the table and put away\.$/);
});

test('what is cut off at an edge of the page has no size left over', () => {
  const paper = { width: 100, height: 200 };
  assert.deepEqual(toBox(paper, -20, 220, 50, 100), [0, 0, 0.5, 0.5]);
  assert.deepEqual(toBox(paper, 50, 100, 120, -40), [0.5, 0.5, 0.5, 0.5]);
});

test('a sentence that begins with the name of a figure stays in the text', () => {
  const doc = readPdfLayout([page(body(40)), page([
    ...column(['We held the drops in water for a day, and none of them moved, as is shown in', 'Figure 1b. The drops are assumed to be round and the glass to be flat and clean, as', 'it was in all of the runs.'], 60, 720),
    item('Figure 2', 60, 640, 10, 'Body-BoldOblique'), item('shows the drops at noon, when the glass had been warm for the whole of the', 106, 640), item('morning.', 60, 628),
    ...body(25, 60, 560),
  ], 2, [rule(585, 60, 500)])]);
  assert.deepEqual(of(doc, 'figure').map((b) => b.label), []);
  const text = of(doc, 'prose').map((b) => b.text).join(' ');
  assert.match(text, /shown in Figure 1b\. The drops are assumed/);
  assert.match(text, /Figure 2 shows the drops at noon/);
});

test('a reference at the top of the next column is no caption', () => {
  const left = column([...Array.from({ length: 40 }, () => long.slice(0, 50)), 'the drops did not move at any time (Fig. 5B and'], 60, 700);
  const right = column(['Supplementary Fig. S5B). A second run gave the', 'same reading as the first.', ...Array.from({ length: 30 }, () => long.slice(0, 50))], 320, 700);
  const doc = readPdfLayout([page([...column(Array.from({ length: 40 }, () => long.slice(0, 50)), 60, 700), ...column(Array.from({ length: 40 }, () => long.slice(0, 50)), 320, 700)]), page([...left, ...right], 2)]);
  assert.equal(of(doc, 'figure').length, 0);
  assert.match(of(doc, 'prose').map((b) => b.text).join(' '), /\(Fig\. 5B and Supplementary Fig\. S5B\)\. A second run gave/);
});

test('a table\'s label in the middle belongs to the caption as wide as the page below it', () => {
  const row = (cells: string[], y: number) => cells.map((c, i) => item(c, 80 + i * 60, y, 8));
  const doc = readPdfLayout([page(body(40)), page([
    item('TABLE I.', 288, 700, 9, 'Body-Bold'),
    ...column(['Times for the drops shown in the figure before, taken with a clock that was set each day by the', 'same hand, and given in seconds.'], 78, 688),
    ...row(['Drop', 'Cold', 'Warm', 'Hot'], 650), ...row(['One', '11.7', '22.5', '113.8'], 634), ...row(['Two', '23.4', '40.6', '69.0'], 618),
    ...body(25, 60, 500),
  ], 2, [rule(664, 78, 300), rule(645, 78, 300), rule(610, 78, 300)])]);
  const tables = of(doc, 'table');
  assert.equal(tables.length, 1);
  assert.match(tables[0].text, /Times for the drops.*given in seconds\.$/);
  assert.ok(tables[0].box && tables[0].box[1] > 0.13, 'the picture holds the table, not the page');
});

test('the halves of a graphical abstract are one picture', () => {
  const doc = readPdfLayout([page([
    item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'), item('Ada Example, Bo C. Sample', 60, 715),
    item('Abstract', 60, 690, 10, 'Body-Bold'), ...body(10, 60, 676), item('Graphical abstract', 60, 530, 10, 'Body-Bold'), ...body(15, 60, 280),
  ], 1, [image(80, 330, 300, 510), image(325, 340, 510, 500)]), page(body(40), 2)]);
  const figures = of(doc, 'figure');
  assert.equal(figures.length, 1);
  assert.ok(figures[0].box && figures[0].box[2] > 0.65, 'both halves are shown');
});

test('a list of authors that runs over lines, with marks, memberships and what each one did', () => {
  const front = (names: PdfTextItem[]) => readPdfLayout([page([
    item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'), ...names,
    item('1 Department of Drops, University of Glass', 60, 670, 8), item('Abstract', 60, 640, 10, 'Body-Bold'), ...body(12, 60, 626), ...body(30, 60, 460),
  ]), page(body(40), 2)]).authors;
  assert.equal(front(column(['Ada Example, Member, IEEE, Bo C. Sample Jr., Cy de Test, and', 'Di Van Specimen, Fellow, IEEE'], 60, 712, 11)), 'Ada Example, Bo C. Sample Jr., Cy de Test, Di Van Specimen');
  assert.equal(front(column(['Ada Example [designed the study, wrote the', 'paper], Bo C. Sample [ran the tests], Cy de Test'], 60, 712, 11)), 'Ada Example, Bo C. Sample, Cy de Test');
});

test('plots side by side keep the labels around them, and a panel made of letters', () => {
  const axes = (x: number) => [0, 60, 120].map((d) => rule(480 + d, x, x + 130));
  const labels = [['0.5', 296, 598], ['Time (s)', 350, 466], ['Time (s)', 495, 466], ['Warm', 350, 610], ['Cold', 495, 610]] as const;
  const molecule = [['H', 100, 580], ['N', 120, 560], ['O', 140, 540], ['R', 100, 520], ['N', 120, 500], ['C', 140, 490], ['O', 160, 500]] as const;
  const doc = readPdfLayout([page(body(40)), page([
    ...labels.map(([t, x, y]) => item(t, x, y, 8, 'Label-Regular')), ...molecule.map(([t, x, y]) => item(t, x, y, 9, 'Label-Regular')),
    ...column(['Figure 1: Slow drops on glass, as seen from above, in the light of a lamp that was set beside it for a day.', 'The bar is one meter long.'], 60, 440, 9),
    ...body(20, 60, 380),
  ], 2, [...axes(320), ...axes(460), { x0: 320, y0: 482, x1: 450, y1: 598, image: false }, { x0: 460, y0: 482, x1: 590, y1: 598, image: false }])]);
  const [figure] = of(doc, 'figure');
  const [x, y, w, h] = figure.box!;
  assert.ok(x * 612 < 101, 'the molecule is shown');
  assert.ok((1 - y) * 792 > 616, 'the titles over the plots are shown');
  assert.ok((1 - y - h) * 792 < 465, 'the words under the axes are shown');
  assert.ok((x + w) * 612 > 590);
  assert.ok(!of(doc, 'prose').some((b) => /Warm|\bN\b/.test(b.text)));
});

test('a picture right under the authors leaves them their names', () => {
  const doc = readPdfLayout([page([
    item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'), item('Ada Example, Bo C. Sample, Cy de Test, Di Van Specimen', 60, 712), item('Department of Drops, University of Glass', 60, 700, 8),
    ...column(['Figure 1: Slow drops on glass, as seen from above, in the light of a lamp that was set beside it for a day.', 'The bar is one meter long.'], 60, 530, 9),
    ...body(30, 60, 480),
  ], 1, [image(60, 548, 500, 690)]), page(body(40), 2)]);
  assert.equal(doc.title, 'How drops of honey settle in warm water');
  assert.equal(doc.authors, 'Ada Example, Bo C. Sample, Cy de Test, Di Van Specimen');
  assert.equal(Math.round((1 - of(doc, 'figure')[0].box![1]) * 792), 694);
});

const front = [item('How drops of honey settle in warm water', 60, 740, 18, 'Body-Bold'), item('Ada Example, Bo C. Sample', 60, 712), item('Abstract', 60, 690, 10, 'Body-Bold'), ...body(6, 60, 676)];
const half = (lines: number, last = long.slice(0, 51)) => Array.from({ length: lines }, (_, i) => (i === lines - 1 ? last : long.slice(0, 51)));
const small = (lines: number) => Array.from({ length: lines }, () => long.slice(0, 63));

test('the dates, address, editor and licence under the first column stay out of its last sentence', () => {
  const notes = column(['Submitted May 2, 2025, and accepted for publication June 5, 2025.', '*Correspondence: ada@glass.example', 'Editor: Di Specimen.', 'https://doi.org/10.1000/slow.2025.04.006', 'Ó 2025 Slow Water Society.', 'This is an open access article under a free', 'licence (http://licence.example/4.0/).'], 60, 150, 8);
  // Far more words in the small print of the references than in the text
  const listed = (x: number) => column(Array.from({ length: 60 }, (_, i) => `${i + 1}. Example, A., and B. Sample. 2001. Slow drops. J. Slow Water.`), x, 740, 8);
  const doc = readPdfLayout([
    page([...front, ...column(half(30, 'and in time these drops, along with the other surfac-'), 60, 570), ...notes, ...column(['tins, came to rest at the foot of the glass.', ...half(35)], 310, 570)]),
    page([...column(half(10), 60, 740), item('REFERENCES', 60, 600, 10, 'Body-Bold')], 2),
    page([...listed(60), ...listed(310)], 3),
  ]);
  const text = doc.blocks.map((b) => b.text).join('\n');
  assert.match(text, /along with the other surfactins, came to rest/);
  assert.doesNotMatch(text, /Submitted|Correspondence|Editor|doi\.org|Slow Water Society|licence/);
});

test('small print on the first page that is no notice is still read', () => {
  const doc = readPdfLayout([page([...front, ...column(half(30), 60, 570), ...column(['* The glass was lent by the', 'town museum for a day.'], 60, 150, 8), ...column(half(36), 310, 570)]), page(body(40), 2)]);
  assert.match(doc.blocks.map((b) => b.text).join('\n'), /The glass was lent by the town museum/);
});

test('the side column of the first page can go on beside the text of the second', () => {
  const aside = (y: number, text: string[]) => column(text, 40, y, 8);
  const main = (lines: number, y: number) => column(Array.from({ length: lines }, () => long.slice(0, 80)), 200, y);
  const doc = readPdfLayout([
    page([
      item('How drops of honey settle in warm water', 200, 700, 18, 'Body-Bold'), item('Ada Example, Bo C. Sample', 200, 670), item('Abstract', 200, 640, 12, 'Body-Bold'), ...main(30, 620),
      ...aside(600, ['Citation: Example A (2025)', 'How drops of honey settle.', 'Received: May 2, 2025', 'Copyright: the authors']),
    ]),
    page([...main(40, 730), ...aside(725, ['Funding: A.E. was paid by', 'the Museum of Glass, which', 'had no say in the study.', 'Competing interests: none.'])], 2),
    page(body(40), 3),
  ]);
  assert.doesNotMatch(doc.blocks.map((b) => b.text).join('\n'), /Funding|Museum of Glass|had no say|Competing/);
});

test('methods as small as the captions are read, not taken for a part of the figure under them', () => {
  const doc = readPdfLayout([page([...front, ...column(half(38), 60, 570), ...column(half(38), 310, 570)]), page([
    ...column(half(55), 60, 740),
    ...column([...small(20), 'and that was the end of the first day.'], 310, 740, 8),
    ...column(['Figure 1. Slow drops on glass, as seen from above, and the', 'lamp beside them.'], 310, 120, 8),
    ...['lamp', 'glass', 'drop'].map((t, i) => item(t, 340 + i * 60, 300 - i * 40, 8, 'Label-Regular')),
  ], 2), page([...column(half(55), 60, 740), ...column(half(55), 310, 740)], 3)]);
  assert.match(of(doc, 'figure')[0].text, /^Figure 1\. Slow drops on glass.*beside them\.$/);
  assert.ok(of(doc, 'prose').some((b) => /the end of the first day\.$/.test(b.text)));
});

test('the charge of an ion is one with its number, and a note after a word stays a note', () => {
  const doc = readPdfLayout([page([
    ...body(12, 60, 700), item('It was lost when Ca', 60, 540), item('2', 146.5, 544, 6), item('+', 149.7, 544, 6), item('left the glass.', 158, 540),
    item('So was the drop', 60, 528), item('9', 128.5, 532, 6), item('–', 131.5, 532, 6), item('11', 134.5, 532, 6), item('that followed.', 146, 528), ...body(12, 60, 516),
  ])]);
  const text = doc.blocks.map((b) => b.text).join('\n');
  assert.match(text, /when \$\\text\{Ca\}\^\{2\+\}\$ left the glass/);
  assert.match(text, /the drop\^9–11 that followed/);
});

test('a caption of a few wide lines beside its figure gets the picture, though the picture reaches into its column', () => {
  const doc = readPdfLayout([page([...front, ...column(half(38), 60, 570), ...column(half(38), 310, 570)]), page([
    ...column(half(38), 60, 740), ...column(half(38), 310, 740),
    ...column(['Figure 1. Slow drops, seen from', 'above, with the lamp beside', 'them and the glass below. See', 'the color version online.'], 400, 200, 8),
  ], 2, [image(60, 90, 384, 250)]), page([...column(half(55), 60, 740), ...column(half(55), 310, 740)], 3)]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => f.label), ['Figure 1']);
  assert.match(figures[0].text, /color version online\.$/);
  const [x, , w] = figures[0].box!;
  assert.ok(x * 612 <= 60 && (x + w) * 612 >= 384 && (x + w) * 612 < 400);
});

test('all panels beside a caption are one figure', () => {
  const caption = column(['Figure 1. Slow drops in', 'the glass, as seen (A)', 'from above, (B) from the', 'side, and (C) after a day', 'in warm water, when they', 'had come to rest at the', 'foot of the glass and the', 'lamp was put out. See the', 'color version online.'], 420, 725, 8);
  const doc = readPdfLayout([page([...front, ...column(half(38), 60, 570), ...column(half(38), 310, 570)]), page([
    ...caption, ...column(half(40), 60, 560), ...column(half(40), 310, 560),
  ], 2, [image(60, 640, 170, 735), image(180, 640, 290, 735), image(300, 640, 400, 735)]), page([...column(half(55), 60, 740), ...column(half(55), 310, 740)], 3)]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => f.label), ['Figure 1']);
  const [x, , w] = figures[0].box!;
  assert.ok(x * 612 <= 60 && (x + w) * 612 >= 400);
});

test('a section that opens with a panel of a figure is text, not a caption', () => {
  const doc = readPdfLayout([page([...front, ...column(half(38), 60, 570), ...column(half(38), 310, 570)]), page([
    ...column([...half(18), 'and then to rest.'], 60, 740), item('Drops settle in order', 60, 498, 10, 'Body-Bold'),
    item('Fig. 2', 60, 480), item('A', 90, 480, 10, 'Body-Italic'), item('shows how the drops came to', 98, 480), ...column([...half(20), 'by noon.'], 60, 468),
    ...column(half(20), 310, 740), ...column(['Figure 1. Slow drops on glass, as seen from above, and the', 'lamp beside them.'], 310, 280, 8),
  ], 2, [image(310, 300, 540, 480)]), page([...column(half(55), 60, 740), ...column(half(55), 310, 740)], 3)]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => f.label), ['Figure 1']);
  assert.match(figures[0].text, /^Figure 1\. Slow drops on glass/);
  assert.ok(figures[0].box);
  assert.ok(of(doc, 'prose').some((b) => /Fig\. 2 A shows how the drops/.test(b.text)));
});

const twoColumns = (pageNumber: number) => page([...column(half(55), 60, 740), ...column(half(55), 310, 740)], pageNumber);

test('a caption that goes on overleaf keeps the line that a word in another type makes a little larger', () => {
  const doc = readPdfLayout([page(body(50, 60, 740)), page([
    ...column(['Figure 1. Slow drops on glass. (A) Drops as seen from above, with the lamp', 'beside them. (B) The same drops after a day in water, together with some'], 60, 80, 9),
  ], 2, [image(60, 120, 500, 700)]), page([
    ...column(['drops from a jar of honey that had stood in the sun beside a glass of old'], 60, 740, 9), item('Mel', 60, 728, 9.5), item('(right), and the glass alone (left).', 78, 728, 9.5), ...body(40, 60, 690),
  ], 3)]);
  const [figure] = of(doc, 'figure');
  assert.match(figure.text, /a glass of old Mel \(right\), and the glass alone \(left\)\.$/);
});

test('the last references are left out too when they are printed larger than the others', () => {
  const entry = (n: number, y: number, size: number) => column([`[${n}] A. Example and B. Sample, Slow drops on wet glass, J. Slow Water`, `${n}, 100 (200${n}).`], 60, y, size);
  const list = Array.from({ length: 8 }, (_, i) => entry(i + 1, 700 - i * 34, 11)).flat();
  const doc = readPdfLayout([page(column(Array.from({ length: 45 }, () => long.slice(0, 80)), 60, 740, 12)), page([item('References', 60, 730, 12, 'Body-Bold'), ...list, ...entry(9, 420, 12), ...entry(10, 380, 12)], 2)]);
  assert.equal(doc.references.length, 10);
  assert.doesNotMatch(doc.blocks.map((b) => b.text).join('\n'), /Example and B\. Sample/);
});

test("a journal's logo at the top of every page is no part of the figure under it", () => {
  const logo = [40, 50, 60, 70].map((x): PdfGraphic => ({ x0: x, y0: 749, x1: x + 8, y1: 761, image: false }));
  const plain = (n: number) => ({ ...twoColumns(n), graphics: logo });
  const doc = readPdfLayout([plain(1), page([...column(['Figure 1. Slow drops on glass, as seen from above, and the lamp.'], 60, 480, 8), ...column(half(33), 60, 440), ...column(half(33), 310, 440)], 2, [...logo, image(55, 500, 540, 742)]), plain(3), plain(4)]);
  const [figure] = of(doc, 'figure');
  assert.equal(figure.label, 'Figure 1');
  assert.ok((1 - figure.box![1]) * 792 < 748);
});

test('a figure that fills its page gets the caption at the top of the next one, which stands on a tint', () => {
  const tint = (y0: number, y1: number): PdfGraphic => ({ x0: 54, y0, x1: 550, y1, image: false });
  const title = item('Figure 1. Slow drops come to rest on glass.', 60, 700, 7, 'Title-Regular');
  const text = column(['(A) Drops as seen from above, with the lamp beside them and the glass below, on the first day of the study. (B) The same drops after a day.', 'Mean of three days. The lamp was put out before the last reading was made.'], 60, 686, 7);
  const doc = readPdfLayout([twoColumns(1), page([], 2, [image(60, 80, 550, 710)]), page([
    title, ...text, ...column(half(45), 60, 640), ...column(half(45), 310, 640),
  ], 3, [tint(670, 710), tint(694, 698), tint(693.5, 694), tint(670, 693.5)]), twoColumns(4)]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => [f.label, f.page]), [['Figure 1', 2]]);
  assert.match(figures[0].text, /come to rest on glass\. \(A\) Drops.*last reading was made\.$/);
  assert.ok(figures[0].box![3] > 0.7);
});

test('a narrow caption keeps its figure when the numbers of an axis stand between them', () => {
  const caption = column(['Fig. 1 | Slow drops on wet', 'glass. The size of a drop', 'after each hour of a day in', 'warm water, with the lamp', 'beside the glass.'], 60, 730, 8);
  const doc = readPdfLayout([twoColumns(1), page([
    ...caption, ...[0, 20, 40, 60].map((n, i) => item(String(n), 205, 600 + i * 35, 8)), ...column(half(40), 60, 560), ...column(half(40), 310, 560),
  ], 2, [image(232, 590, 550, 735)]), twoColumns(3)]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => f.label), ['Figure 1']);
  assert.ok(figures[0].box![2] * 612 > 310);
});

test('labels set in wide letters are read as one word', async () => {
  const text = [['F I G U R E 1', 60, 400], ['Slow drops.', 130, 400], ['T A B L E 2', 60, 200], ['A B C', 60, 100]] as const;
  const sheet = {
    pageNumber: 1,
    view: [0, 0, 612, 792],
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({ items: text.map(([str, x, y]) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 4.5, height: 10, fontName: 'F1', hasEOL: false })), styles: {} }),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    commonObjs: { get: () => ({ name: 'ABCDEF+Body-Regular' }), has: () => true },
    objs: { get: () => null, has: () => false },
  };
  const read = await readPageItems(sheet as unknown as Parameters<typeof readPageItems>[0], {});
  assert.deepEqual(read.items.map((it) => it.str), ['FIGURE 1', 'Slow drops.', 'TABLE 2', 'A B C']);
});

test('the line across the page above a figure is no part of its picture', () => {
  const line = (y: number): PdfGraphic => ({ x0: 40, y0: y, x1: 575, y1: y + 0.5, image: false });
  const doc = readPdfLayout([twoColumns(1), page([
    ...column(half(30), 60, 740), ...column(['Figure 1. Slow drops on glass, as seen from above, and the', 'lamp beside them.'], 310, 480, 8), ...column(half(18), 310, 440), ...column(half(18), 60, 370),
  ], 2, [line(706), image(330, 500, 540, 700)]), twoColumns(3)]);
  const [figure] = of(doc, 'figure');
  assert.equal(figure.label, 'Figure 1');
  assert.ok(figure.box![0] * 612 > 300);
});

test('the names that run up beside the axes are inside the picture of a figure', () => {
  const name = (str: string, x: number, y: number, isDown = false): PdfTextItem => ({ ...item(str, x, y, 12), rotated: true, ...(isDown ? { isDown } : {}) });
  const sheet = (extra: PdfTextItem[]) => page([...column(['Figure 1. Slow drops on glass, as seen from above, and the lamp that', 'stood beside them for a day.'], 60, 480, 9), ...body(28, 60, 440), ...extra], 2, [image(150, 500, 400, 700)]);
  const [plain, named, stamped] = [[], [name('Drops', 135, 580), name('Hours', 415, 620, true)], [name('arXiv:2612.00000v1', 135, 520)]].map((extra) => of(readPdfLayout([page(body(40)), sheet(extra)]), 'figure')[0].box!);
  assert.ok(plain[0] * 612 > 140, 'the drawing alone');
  assert.ok(named[0] * 612 < 126 && (named[0] + named[2]) * 612 > 424, 'with both names');
  assert.deepEqual(stamped, plain);
});

test('pictures at the end of a manuscript, each with its number alone, join their captions', () => {
  const caption = (n: number, y: number) => column([`Figure ${n}. Slow drops on glass, as seen from above, and the lamp that`, 'stood beside them for a day.'], 60, y, 9);
  const doc = readPdfLayout([
    page([...body(20, 60, 720), ...caption(1, 440), ...caption(2, 400), ...caption(3, 360), ...body(12, 60, 300)]), page(body(40), 2),
    ...[1, 2, 3].map((n) => page([item(`Figure ${n}`, 16, 752, 12, 'Body-Bold'), item('a', 110, 740, 18, 'Body-Bold'), item('b', 340, 740, 18, 'Body-Bold')], n + 2, [image(120, 420, 330, 760), image(360, 420, 540, 580), image(365, 600, 540, 760)])),
  ]);
  const figures = of(doc, 'figure');
  assert.deepEqual(figures.map((f) => [f.label, f.page]), [['Figure 1', 3], ['Figure 2', 4], ['Figure 3', 5]]);
  assert.ok(figures.every((f) => /stood beside them for a day\.$/.test(f.text) && f.box![2] * 612 > 420 && f.box![3] * 792 > 330));
});

test('a letter stays when hidden text begins almost where it does', async () => {
  const OPS = { save: 1, restore: 2, constructPath: 3, clip: 4, endPath: 5, beginText: 6, setFont: 7, setTextMatrix: 8, showText: 9, rectangle: 19 };
  const write = (str: string, x: number, clip: number[]): [number, unknown[]][] => [
    [OPS.save, []], [OPS.constructPath, [[OPS.rectangle], [clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]], clip]], [OPS.clip, []], [OPS.endPath, []],
    [OPS.beginText, []], [OPS.setFont, ['F1', 1]], [OPS.setTextMatrix, [9, 0, 0, 9, x, 228]], [OPS.showText, [[{ unicode: str, width: 600 }]]], [OPS.restore, []],
  ];
  const list = [...write('μ', 468.9, [360, 226, 383, 237]), ...write('V', 468, [468, 226, 528, 237])];
  const sheet = {
    pageNumber: 1,
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({ items: [['μ', 468.9], ['V', 468]].map(([str, x]) => ({ str, transform: [9, 0, 0, 9, x, 228], width: 5, height: 9, fontName: 'F1', hasEOL: false })), styles: {} }),
    getOperatorList: async () => ({ fnArray: list.map(([fn]) => fn), argsArray: list.map(([, args]) => args) }),
    commonObjs: { get: () => ({ name: 'ABCDEF+Body-Regular' }), has: () => true },
    objs: { get: () => null, has: () => false },
  };
  const read = await readPageItems(sheet as unknown as Parameters<typeof readPageItems>[0], OPS);
  assert.deepEqual(read.items.map((it) => it.str), ['V']);
});

test('the leading and the font set inside a drawing end with it', async () => {
  const OPS = { save: 1, restore: 2, constructPath: 3, clip: 4, endPath: 5, beginText: 6, setFont: 7, setTextMatrix: 8, showText: 9, setLeading: 10, nextLine: 11, rectangle: 19 };
  const list: [number, unknown[]][] = [
    [OPS.constructPath, [[OPS.rectangle], [0, 350, 612, 442], [0, 350, 612, 792]]], [OPS.clip, []], [OPS.endPath, []],
    [OPS.setFont, ['F1', 10]], [OPS.setLeading, [100]],
    [OPS.save, []], [OPS.setLeading, [10]], [OPS.restore, []],
    [OPS.beginText, []], [OPS.setTextMatrix, [1, 0, 0, 1, 60, 400]], [OPS.showText, [[{ unicode: 'A', width: 600 }]]], [OPS.nextLine, []], [OPS.showText, [[{ unicode: 'B', width: 600 }]]],
  ];
  const sheet = {
    pageNumber: 1,
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({ items: [['A', 400], ['B', 300]].map(([str, y]) => ({ str, transform: [10, 0, 0, 10, 60, y], width: 6, height: 10, fontName: 'F1', hasEOL: false })), styles: {} }),
    getOperatorList: async () => ({ fnArray: list.map(([fn]) => fn), argsArray: list.map(([, args]) => args) }),
    commonObjs: { get: () => ({ name: 'ABCDEF+Body-Regular' }), has: () => true },
    objs: { get: () => null, has: () => false },
  };
  const read = await readPageItems(sheet as unknown as Parameters<typeof readPageItems>[0], OPS);
  assert.deepEqual(read.items.map((it) => it.str), ['A']);
});
