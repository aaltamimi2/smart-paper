import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutTex } from '../../src/lib/reading/mathLayout.ts';
import { readPageItems } from '../../src/lib/reading/pdfItems.ts';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import type { PdfGraphic, PdfPageText, PdfTextItem } from '../../src/lib/reading/pdfLines.ts';
import { proseToSpeech } from '../../src/lib/reading/proseToSpeech.ts';
import { texToSpeech } from '../../src/lib/reading/texToSpeech.ts';

/* Formulas the way journals' PDFs store them, made up here: no text of a real paper is stored. */

/* What is said */

const said: [string, string][] = [
  // A minus between two numbers can mean "to"
  ['sheared at $500-2000$ $s^{-1}$ in water', 'sheared at 500 to 2000 per second in water'],
  ['where $x=5-3$ is two', 'where x equals 5 minus 3 is two'],
  // A formula that is set partly as text keeps its power
  ['the slope $\\delta T/(\\delta$$X)^{2}$ is small', 'the slope delta T over the quantity delta X, squared is small'],
  ['the ratio $C/(1-$a)^3 grows', 'the ratio C over the quantity 1 minus a, cubed grows'],
  // Signs that had no words
  ['an acid HA $\\rightleftharpoons$ H⁺ + A⁻ here', 'an acid HA in equilibrium with H plus plus A minus here'],
  ['½ of the drops', 'one half of the drops'],
  ['from the 5′ end', 'from the 5 prime end'],
  ['where $j\\nsim i$ holds', 'where j is not similar to i holds'],
];
for (const [text, speech] of said) test(`formulas in a sentence: ${text}`, () => assert.equal(proseToSpeech(text), speech));

test('ranges, equilibria, radicals and derivatives at a point are said in formulas', () => {
  assert.equal(texToSpeech('500-2000\\text{ s}^{-1}'), '500 to 2000 per second');
  assert.equal(texToSpeech('A\\rightleftharpoons B'), 'A is in equilibrium with B');
  assert.equal(texToSpeech('\\text{HO}_{2}^{\\bullet}'), 'HO 2 radical');
  assert.equal(texToSpeech('\\text{O}_{2}^{\\bullet-}'), 'O sub 2 radical anion');
  assert.equal(texToSpeech('\\frac{a}{b}|_{Q}+\\frac{c}{d}|_{Q}'), 'a over b, evaluated at Q, plus c over d, evaluated at Q');
  assert.equal(texToSpeech('\\frac{a}{b}|_{Q}(x)\\\\ +c|_{Q}(x)').split(' ')[1], 'over', 'and never fall apart into letters');
});

/* How letters on a page become a formula */

type Glyph = Parameters<typeof layoutTex>[0][number];
const glyph = (str: string, x: number, y = 100, size = 10, font = 'CMMI10', width = str.length * size * 0.5): Glyph => ({ str, x, y, size, font, width });
const bar = (x0: number, x1: number, y: number) => ({ x0, x1, y });

test('a formula that lost a part is not shown as if it were whole', () => {
  const sum = [glyph('x', 0), glyph('=', 8, 100, 10, 'CMR10'), glyph('λ', 40)];
  assert.equal(layoutTex(sum, [bar(22, 30, 102.5)]), null, 'the numbers of a fraction went to another line');
  assert.equal(layoutTex([glyph('v', 0), glyph('+', 6, 100, 10, 'CMR10'), glyph('+', 14, 100, 10, 'CMR10'), glyph('v', 22)], []), null, 'an index as large as the letters');
});

test('units and functions whose letters are stored one by one are words again', () => {
  const roman = (str: string, x: number) => glyph(str, x, 100, 10, 'CMR10');
  assert.equal(layoutTex([roman('e', 0), roman('x', 5), roman('p', 10), glyph('t', 17)], [])?.replace(/\s/g, ''), '\\expt');
});

test('in the font of author manuscripts "ka" is a product and "nm" a unit', () => {
  const stix = (str: string, x: number, y = 100, size = 10) => glyph(str, x, y, size, 'STIXMath');
  assert.equal(layoutTex([stix('ka', 0), glyph('=', 14, 100, 10, 'STIXMath'), stix('Jx', 24)], []), 'ka=Jx');
  assert.match(layoutTex([stix('d', 0), stix('=', 8), stix('20', 18), stix('nm', 32)], []) ?? '', /\\text\{ ?nm\}/);
});

/* What a page holds besides its text */

interface Run { str: string; x: number; y: number; size?: number; font?: string; width?: number; form?: number }
interface Sign { outline: string; box: [number, number, number, number]; points?: [number, number][] }
const FNS = ['save', 'restore', 'transform', 'beginText', 'endText', 'setTextMatrix', 'moveText', 'setFont', 'showText', 'constructPath', 'fill', 'moveTo', 'lineTo', 'curveTo', 'closePath', 'paintFormXObjectBegin', 'paintFormXObjectEnd'];
const OPS = Object.fromEntries(FNS.map((n, i) => [n, i + 1]));
const STEP: Record<string, string> = { m: 'moveTo', l: 'lineTo', c: 'curveTo', z: 'closePath' };

/** A page of PDF.js: what it writes and draws, and the pieces of text that PDF.js makes of it */
async function read(runs: Run[], signs: Sign[] = [], found: Run[] = runs, paths: Record<string, string> = {}) {
  const steps: [string, unknown[]][] = [];
  let open = 0;
  for (const r of runs) {
    if ((r.form ?? 0) !== open) {
      if (open) steps.push(['paintFormXObjectEnd', []]);
      if (r.form) steps.push(['paintFormXObjectBegin', [[1, 0, 0, 1, 0, 0], [40, 60, 300, 140]]]);
      open = r.form ?? 0;
    }
    const size = r.size ?? 10;
    steps.push(['beginText', []], ['setFont', [r.font ?? 'Body-Regular', size]], ['setTextMatrix', [1, 0, 0, 1, r.x, r.y]]);
    steps.push(['showText', [[...r.str].map((c) => ({ unicode: c, fontChar: c, width: ((r.width ?? r.str.length * size * 0.5) / r.str.length / size) * 1000, isSpace: c === ' ' }))]], ['endText', []]);
  }
  if (open) steps.push(['paintFormXObjectEnd', []]);
  for (const { outline, box: [x0, y0, x1, y1], points } of signs) {
    const corners = points ?? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const at: number[] = [];
    let n = 0;
    for (const letter of outline.replace(/z/g, '')) for (let k = 0; k < (letter === 'c' ? 3 : 1); k++) at.push(...corners[(letter === 'c' ? n : n++) % corners.length]);
    steps.push(['constructPath', [[...outline].map((c) => OPS[STEP[c]]), at, [x0, y0, x1, y1]]], ['fill', []]);
  }
  const page = {
    pageNumber: 1,
    view: [0, 0, 612, 792],
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({ items: found.map((r) => ({ str: r.str, transform: [r.size ?? 10, 0, 0, r.size ?? 10, r.x, r.y], width: r.width ?? r.str.length * (r.size ?? 10) * 0.5, height: 10, fontName: r.font ?? 'Body-Regular', hasEOL: false })), styles: {} }),
    getOperatorList: async () => ({ fnArray: steps.map(([n]) => OPS[n]), argsArray: steps.map(([, a]) => a) }),
    commonObjs: { get: (id: string) => paths[id] ?? { name: `ABCDEF+${id}` }, has: () => true },
    objs: { get: () => null, has: () => false },
  };
  const { items } = await readPageItems(page as unknown as Parameters<typeof readPageItems>[0], OPS);
  return items.filter((it) => it.str.trim());
}
const strings = (items: { str: string }[]) => items.map((it) => it.str.trim());

test('signs that a journal draws are read among the letters', async () => {
  const words = [{ str: 'where a', x: 60, y: 100, width: 35 }, { str: 'b holds', x: 108, y: 100, width: 35 }];
  const lessOrEqual: Sign = { outline: 'mlllllllzmllllz', box: [98, 98.9, 105, 106], points: [[105, 98.9], [98, 102.5], [105, 106], [104.9, 105]] };
  assert.deepEqual(strings(await read(words, [lessOrEqual])), ['where a', '≤', 'b holds']);
  // The same outline turned round
  assert.deepEqual(strings(await read(words, [{ ...lessOrEqual, points: [[98, 98.9], [105, 102.5], [98, 106], [98.1, 105]] }])), ['where a', '≥', 'b holds']);
});

test('a drawn stroke is a minus on the line and a bar over a letter', async () => {
  const sign: Sign = { outline: 'mlllllllzmllllz', box: [20, 98.9, 27, 106], points: [[27, 98.9], [20, 102.5], [27, 106], [26.9, 105]] };
  const letters = [{ str: 'x', x: 10, y: 100, width: 5 }, { str: 'H', x: 60, y: 100, width: 7 }, { str: 'n', x: 90, y: 100, width: 5 }];
  const over = await read(letters, [sign, { outline: 'mllllz', box: [60.5, 107.6, 66, 108.1] }]);
  assert.deepEqual(strings(over).slice(-3), ['¯', 'H', 'n']);
  const between = await read(letters, [sign, { outline: 'mllllz', box: [76, 102.2, 81.5, 102.7] }]);
  assert.deepEqual(strings(between).slice(-3), ['H', '−', 'n']);
});

test('formulas written font by font are put back in order', async () => {
  const math = (str: string, x: number, font = 'Text-Italic'): Run => ({ str, x, y: 100, font, width: 5, form: 1 });
  const runs = [math('G', 60), math('z', 72), math('d', 84), math('z', 90), math('(', 66, 'Text-Regular'), math(')', 78, 'Text-Regular')];
  assert.equal(strings(await read(runs)).join(''), 'G(z)dz');
});

test('brackets built from pieces are one sign', async () => {
  const piece = (str: string, x: number, y: number): Run => ({ str, x, y, font: 'Mathematica2', width: 4 });
  const items = strings(await read([{ str: 'x', x: 50, y: 100, width: 5 }, piece('i', 60, 112), piece('j', 60, 104), piece('k', 60, 96), { str: 'a', x: 66, y: 100, width: 5 }, piece('y', 74, 112), piece('z', 74, 104), piece('{', 74, 96)]));
  assert.deepEqual([...items].sort(), ['(', ')', 'a', 'x']);
});

test('an index that PDF.js joined to its letter is taken off again', async () => {
  const runs = [{ str: 'where m', x: 60, y: 100, width: 35 }, { str: 'j', x: 95, y: 97.6, width: 3 }, { str: ' is', x: 98, y: 100, width: 12 }];
  const items = await read(runs, [], [{ str: 'where mj is', x: 60, y: 100, width: 50 }]);
  assert.deepEqual(items.map((it) => [it.str.trim(), it.y]), [['where m', 100], ['j', 97.6], ['is', 100]]);
});

test('a line stretched to its column is not spelled letter by letter', async () => {
  const runs = [{ str: 'two', x: 60, y: 100, width: 20 }, { str: 'scales', x: 88, y: 100, width: 34 }, { str: 'a', x: 130, y: 100, width: 5 }, { str: 'b', x: 140, y: 100, width: 5 }];
  const items = await read(runs, [], [{ str: 't w o', x: 60, y: 100, width: 20 }, { str: 's c a l e s', x: 88, y: 100, width: 34 }, { str: 'a b', x: 130, y: 100, width: 15 }]);
  assert.deepEqual(strings(items), ['two', 'scales', 'a b']);
});

/** A glyph's outline as PDF.js stores it: closed lines around the given boxes, or through the given corners */
const outlined = (...lines: [number, number][][]) => lines.map((l) => `M${l.map(([x, y]) => `${x} ${y}`).join('L')}Z`).join('');
const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('the signs of MathType\'s fonts, numbered anew in every paper, are read by their shape', async () => {
  const theta = outlined(box(0.07, -0.01, 0.74, 0.67), box(0.16, 0.01, 0.65, 0.65), box(0.26, 0.22, 0.55, 0.44));
  const much = outlined([[0.6, -0.11], [0.06, 0.23], [0.6, 0.58]], [[0.93, -0.11], [0.38, 0.23], [0.93, 0.58]]);
  const least = outlined([[0.09, 0.05], [0.71, 0.35], [0.09, 0.65]], box(0.09, -0.15, 0.71, 0.17));
  const runs = [
    { str: 'as', x: 50, y: 100, width: 9 }, { str: '\u0003', x: 62, y: 100, font: 'RMTMI', width: 8.02 },
    // Numbered like a line's end, which PDF.js leaves out
    { str: '\n', x: 73, y: 100, font: 'MTSY', width: 9.84 }, { str: 'c', x: 86, y: 100, width: 5 }, { str: '\u0002', x: 94, y: 100, font: 'MSAM10', width: 7.99 }, { str: 'd', x: 105, y: 100, width: 5 },
  ];
  const paths = { 'RMTMI_path_\u0003': theta, 'MTSY_path_\n': much, 'MSAM10_path_\u0002': least };
  assert.deepEqual(strings(await read(runs, [], runs.filter((r) => r.str !== '\n'), paths)), ['as', 'Θ', '≪', 'c', '≥', 'd']);
});

test('"≠" is read where its stroke has the number of a tab', async () => {
  const runs = [{ str: 'm', x: 50, y: 100, width: 7 }, { str: '\t', x: 60, y: 100, font: 'MTSY', width: 0 }, { str: '=', x: 60, y: 100, width: 7 }, { str: 'k', x: 70, y: 100, width: 5 }];
  const stroke = outlined([[0.14, -0.2], [0.64, 0.67], [0.6, 0.67]]);
  assert.deepEqual(strings(await read(runs, [], runs.filter((r) => r.str !== '\t'), { 'MTSY_path_\t': stroke })), ['m', '≠', 'k']);
});

test('fonts that store a sign as another character', async () => {
  // The prime of "C′" with an index is a raised full stop
  assert.deepEqual(strings(await read([{ str: 'C', x: 50, y: 100, font: 'MTMI' }, { str: '.', x: 57, y: 104, size: 7, font: 'MTSYN' }, { str: 'P', x: 57, y: 97, size: 7, font: 'MTMI' }])), ['C', '′', 'P']);
  assert.deepEqual(strings(await read([{ str: '19 ', x: 50, y: 100 }, { str: '5', x: 66, y: 100, font: 'AdvPS586D' }, { str: ' 8 nm', x: 72, y: 100 }])), ['19', '±', '8 nm']);
  assert.deepEqual(strings(await read([{ str: '1', x: 50, y: 100 }, { str: '=', x: 56, y: 100, font: 'AdvTTd0b5fdba.I' }, { str: '(c − 2)', x: 62, y: 100 }])), ['1', '/', '(c − 2)']);
});

/* Pictures */

const item = (str: string, x: number, y: number, size = 10, font = 'Body-Regular'): PdfTextItem => ({ str, x, y, width: str.length * size * 0.45, size, font, rotated: false });
const sheet = (items: PdfTextItem[], graphics: PdfGraphic[] = []): PdfPageText => ({ pageNumber: 1, width: 612, height: 792, items, graphics });
const column = (text: string[], x: number, y: number, size = 10) => text.map((t, i) => item(t, x, y - i * size * 1.2, size));
const long = 'the sample was held in water until every part of it had settled and the reading was steady again in';

test('the white box around a caption doesn\'t join two figures into one', () => {
  const caption = (n: number, y: number) => column([`Figure ${n}. Slow drops on glass, as seen`, 'from above, and the lamp beside them.'], 66, y, 9);
  const frame = (x0: number, y0: number, x1: number, y1: number, image = true): PdfGraphic => ({ x0, y0, x1, y1, image });
  const doc = readPdfLayout([sheet(
    [...caption(4, 530), ...caption(5, 330), ...column(Array.from({ length: 34 }, () => long.slice(0, 50)), 330, 720), ...column(Array.from({ length: 12 }, () => long.slice(0, 50)), 60, 280)],
    [frame(60, 545, 300, 720), frame(60, 512, 300, 544, false), frame(60, 345, 300, 510), frame(60, 312, 300, 344, false)],
  )]);
  const figures = doc.blocks.filter((b) => b.kind === 'figure');
  assert.deepEqual(figures.map((f) => f.label), ['Figure 4', 'Figure 5']);
  for (const f of figures) assert.ok(f.box && f.box[3] * 792 < 185, `${f.label} shows itself only`);
});
