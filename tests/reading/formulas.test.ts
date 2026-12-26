import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutTex } from '../../src/lib/reading/mathLayout.ts';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import type { PdfGraphic, PdfTextItem } from '../../src/lib/reading/pdfLines.ts';
import { proseToSpeech } from '../../src/lib/reading/proseToSpeech.ts';
import { texToSpeech } from '../../src/lib/reading/texToSpeech.ts';
import { column, item, long, page, readSheet, type Found } from './support.ts';

/* Formulas the way journals' PDFs store them, made up here: no text of a real paper is stored. */

const said: [string, string][] = [
  // A minus between two numbers can mean "to"
  ['sheared at $500-2000$ $s^{-1}$ in water', 'sheared at 500 to 2000 per second in water'],
  ['where $x=5-3$ is two', 'where x equals 5 minus 3 is two'],
  // In many PDFs a formula holds only one half of a range
  ['sheared at $k\\approx500-$2000 $s^{-1}$ in water', 'sheared at k is approximately 500 to 2000 per second in water'],
  ['waits of 0$-10\\mu$s here', 'waits of 0 to 10 microseconds here'],
  ['a slope of (2$-5)\\times10^{3}$ here', 'a slope of the quantity 2 to 5, times 10 to the 3 here'],
  ['with weight 1 $-\\lambda$ here', 'with weight 1 minus lambda here'],
  ['from $\\text{10}^{-7}-\\text{10}^{-5}$ in all', 'from 10 to the negative 7 to 10 to the negative 5 in all'],
  // Labels that face each other are no range
  ['the C24–C39 mismatch opens', 'the C24-C39 mismatch opens'],
  ['carbons C12–C18 move', 'carbons C12 to C18 move'],
  ['a force of 5 kcal/mol$\\boldsymbol{\\cdot}$Å^4 here', 'a force of 5 kilocalories per mole per angstrom to the 4 here'],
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

test('a value at a place is no sequence', () => {
  assert.equal(texToSpeech('(dH/dZ)_{Z=0}=1'), 'd H over d Z, at Z equals 0, equals 1');
  assert.match(texToSpeech('(a_{n})_{n\\geq1}'), /^the sequence/);
});

test('ranges, equilibria, radicals and derivatives at a point are said in formulas', () => {
  assert.equal(texToSpeech('500-2000\\text{ s}^{-1}'), '500 to 2000 per second');
  assert.equal(texToSpeech('A\\rightleftharpoons B'), 'A is in equilibrium with B');
  assert.equal(texToSpeech('\\text{HO}_{2}^{\\bullet}'), 'HO 2 radical');
  assert.equal(texToSpeech('\\text{O}_{2}^{\\bullet-}'), 'O sub 2 radical anion');
  assert.equal(texToSpeech('\\frac{a}{b}|_{Q}+\\frac{c}{d}|_{Q}'), 'a over b, evaluated at Q, plus c over d, evaluated at Q');
  assert.equal(texToSpeech('\\frac{a}{b}|_{Q}(x)\\\\ +c|_{Q}(x)').split(' ')[1], 'over', 'and never fall apart into letters');
});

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

test('large indices and full-size limits of a sum stay with their letters', () => {
  // The index is as large as the letters, and there are more of them than letters
  const steps = [glyph('B', 0), glyph('k', 6, 97.5), glyph('+', 11, 97.5, 10, 'CMR10', 6), glyph('1', 17, 97.5, 10, 'CMR10'), glyph('s', 23), glyph('k', 28, 97.5), glyph('+', 33, 97.5, 10, 'CMR10', 6), glyph('1', 39, 97.5, 10, 'CMR10'), glyph('=', 47, 100, 10, 'CMR10', 7), glyph('g', 57)];
  assert.equal(layoutTex(steps, []), 'B_{k+1}s_{k+1}=g');
const sum = [glyph('F', 0), glyph('=', 9, 100, 10, 'CMR10', 7), glyph('∑', 20, 110.7, 14.5, 'DrawnMathExtension', 23), glyph('m', 28, 113.2), glyph('k', 20, 88.7), glyph('=', 26, 88.7, 10, 'CMR10', 7), glyph('1', 34, 88.7, 10, 'CMR10'), glyph('c', 45)];
  assert.equal(layoutTex(sum, []), 'F=\\sum_{k=1}^{m}c');
});

test('a formula that was put together wrongly stays a picture', () => {
  const roman = (str: string, x: number, y = 100, size = 10) => glyph(str, x, y, size, 'CMR10');
  assert.equal(layoutTex([glyph('a', 21, 107), glyph('b', 21, 93), glyph('n', 30, 97, 7), roman('=', 38), glyph('x', 48)], [bar(20, 28, 102.5)]), null, 'an index on a fraction');
  assert.equal(layoutTex([glyph('g', 0), roman('=', 8), glyph('E', 18), roman('=', 28)], []), null, 'nothing after the equals sign');
  assert.equal(layoutTex([glyph('q', 0), roman('()', 6), roman('=', 20), glyph('x', 30)], []), null, 'brackets that lost what they hold');
  assert.equal(layoutTex([glyph('y', 0), roman('=', 8), glyph('x', 18), roman('(9)', 60)], []), 'y=x', 'the number of the equation is no part of it');
});

interface Run extends Found { form?: number }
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
  const { items } = await readSheet(found, steps, OPS, paths);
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

test('a drawn triangle on its point is the sign of a gradient', async () => {
  const letters = [{ str: 'K', x: 50, y: 100, width: 7 }, { str: '=', x: 60, y: 100, width: 7 }, { str: 'f', x: 78, y: 100, width: 4 }];
  // One outer line of five points and an inner one of four, as wide as a letter
  const triangle = (tip: number, flat: number): Sign => ({ outline: 'mllllzmlllz', box: [70, 100, 76, 106.7], points: [[70, flat], [73, tip], [73, tip], [76, flat], [76, flat], [71, flat], [73, tip], [75, flat], [71, flat]] });
  assert.deepEqual(strings(await read(letters, [triangle(100, 106.7)])), ['K', '=', '∇', 'f']);
  assert.deepEqual(strings(await read(letters, [triangle(106.7, 100)])), ['K', '=', 'Δ', 'f']);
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

test('"m s⁻¹" is not made milliseconds', async () => {
  const runs = [{ str: 'm s', x: 60, y: 100, width: 15 }, { str: '−1', x: 75, y: 104, size: 7, width: 8 }];
  assert.deepEqual(strings(await read(runs)), ['m s', '−1']);
  // What PDF.js spells with spaces although the page has none
  assert.deepEqual(strings(await read([{ ...runs[0], str: 'ms' }, runs[1]], [], runs)), ['m s', '−1']);
});

test('brackets that are written in one go take in what stands between them', async () => {
  const runs = [{ str: 'x', x: 50, y: 100, width: 5 }, { str: '()', x: 56, y: 100, width: 11 }, { str: 't', x: 60, y: 100, width: 3 }];
  assert.deepEqual(strings(await read(runs)).sort(), ['(', ')', 't', 'x']);
  const [open, close] = (await read(runs)).filter((it) => /[()]/.test(it.str));
  assert.ok(open.x < 60 && close.x >= 63);
});

test('large bars and brackets with the number of a line\'s end stand on the line of their formula', async () => {
  const big = { font: 'AdvP4C4E46', size: 8, width: 3 };
  // Two pieces of a bar, hung from above, and a bracket
  const signs = [{ str: '\f', x: 97, y: 107, ...big }, { str: '\f', x: 97, y: 102, ...big }, { str: '\v', x: 106, y: 106.5, ...big }];
  const text = [{ str: 'states', x: 60, y: 100, width: 30 }, { str: 'φ', x: 100, y: 100, width: 5 }, { str: 'where', x: 114, y: 100, width: 25 }];
  const items = await read([...text, ...signs], [], text);
  assert.deepEqual(items.map((it) => it.str.trim()).sort(), ['states', 'where', '|', 'φ', '⟩'].sort());
  assert.ok(items.every((it) => it.y === 100), 'none stands above the line, where it would tear the sentence apart');
});

test('fonts that store a sign as another character', async () => {
  // The prime of "C′" with an index is a raised full stop
  assert.deepEqual(strings(await read([{ str: 'C', x: 50, y: 100, font: 'MTMI' }, { str: '.', x: 57, y: 104, size: 7, font: 'MTSYN' }, { str: 'P', x: 57, y: 97, size: 7, font: 'MTMI' }])), ['C', '′', 'P']);
  assert.deepEqual(strings(await read([{ str: '19 ', x: 50, y: 100 }, { str: '5', x: 66, y: 100, font: 'AdvPS586D' }, { str: ' 8 nm', x: 72, y: 100 }])), ['19', '±', '8 nm']);
  assert.deepEqual(strings(await read([{ str: '1', x: 50, y: 100 }, { str: '=', x: 56, y: 100, font: 'AdvTTd0b5fdba.I' }, { str: '(c − 2)', x: 62, y: 100 }])), ['1', '/', '(c − 2)']);
});

const sheet = (items: PdfTextItem[], graphics: PdfGraphic[] = []) => page(items, 1, graphics);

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

test('a wide hat stays with its letter within a sentence', () => {
  // TeX writes the hat first, and it reaches past the letter
  const line = [item('while', 60, 700), item('b', 86, 702.5, 10, 'CMEX10'), item('B', 84, 700, 10, 'CMMI10'), item('ranges from low to high in every run', 94, 700)];
  line[1].width = 5.5;
  line[2].width = 7.6;
  const { blocks } = readPdfLayout([sheet([...line, ...column(Array.from({ length: 12 }, () => long.slice(0, 50)), 60, 688)])]);
  assert.match(blocks[0].text, /^while \$\\hat\{B\}\$ ranges from low/);
});

test('an equation keeps its number when that stands in square brackets', () => {
  const equation = [math('v', 130, 480), roman('=', 140, 480), math('a', 152, 480), math('t', 158, 480), roman('+', 168, 480), math('w', 180, 480), item('[3]', 285, 480)];
  const { blocks } = readPdfLayout([sheet([...filler(720, 18), ...equation, ...filler(450, 18)])]);
  const [block] = blocks.filter((b) => b.kind === 'equation');
  assert.equal(block.label, 'Equation (3)');
  assert.equal(block.tex, 'v=at+w');
});

/** A column of running text beside or around what is tested */
const filler = (y: number, n: number, x = 60) => column(Array.from({ length: n }, () => long.slice(0, 54)), x, y);
const math = (str: string, x: number, y: number, size = 10) => item(str, x, y, size, 'CMMI10');
const roman = (str: string, x: number, y: number, size = 10) => item(str, x, y, size, 'CMR10');
const line = (x0: number, x1: number, y: number): PdfGraphic => ({ x0, x1, y0: y, y1: y + 0.5, image: false });

test('the number of an equation in square brackets may stand close behind it', () => {
  const equation = [math('v', 130, 480), roman('=', 140, 480), math('a', 152, 480), roman('+', 162, 480), math('w', 174, 480), item('[8]', 184, 480)];
  const [block] = readPdfLayout([sheet([...filler(720, 18), ...equation, ...filler(450, 18)])]).blocks.filter((b) => b.kind === 'equation');
  assert.equal(block.label, 'Equation (8)');
  assert.equal(block.tex, 'v=a+w');
});

test('two numbered equations close to each other keep their own fractions', () => {
  // The numerator of the second stands nearer to the line of the first
  const first = [math('u', 90, 500), roman('=', 100, 500), math('a', 112, 500), roman('+', 122, 500), math('b', 134, 500), roman('(1)', 280, 500)];
  const second = [math('w', 90, 474), roman('=', 100, 474), math('b', 114, 481), math('d', 114, 467), math('c', 126, 474), roman('(2)', 280, 474)];
  const { blocks } = readPdfLayout([sheet([...filler(720, 16), ...first, ...second, ...filler(440, 18)], [line(112, 121, 476.5)])]);
  assert.deepEqual(blocks.filter((b) => b.kind === 'equation').map((b) => [b.label, b.tex]), [['Equation (1)', 'u=a+b'], ['Equation (2)', 'w=\\frac{b}{d}c']]);
});

test('a small fraction in a caption doesn\'t end it', () => {
  // The line with the fraction stands a little further down than the others
  const caption = [...column(['Figure 2. Drops on a cold glass plate, seen from above', 'and from the side by the light of a lamp that was hung'], 60, 500), item('where the share of the fall', 60, 472.5), item('K salt', 200, 476.5, 5.5), item('K salt + 1', 196, 468.5, 5.5), item('k', 224, 472.5), item('salt', 229, 471, 5.5), item('and k', 243, 472.5), item('water', 268, 471, 5.5), item('fell.', 284, 472.5), item('(b) The lamp was moved twice a day.', 60, 460)];
  const { blocks } = readPdfLayout([sheet([...caption, ...filler(430, 25), ...filler(720, 48, 330)], [{ x0: 60, y0: 520, x1: 300, y1: 720, image: true }, line(196, 221, 474.5)])]);
  assert.match(blocks.find((b) => b.kind === 'figure')?.text ?? '', /fell\..*The lamp was moved twice a day\.$/);
});

test('a picture wider than its column is cut only where text stands beside it', () => {
  const picture: PdfGraphic = { x0: 300, y0: 520, x1: 570, y1: 720, image: true };
  const caption = column(['Figure 3. Drops on a cold glass plate, seen from above'], 330, 505);
  const at = (besideIt: PdfTextItem[]) => readPdfLayout([sheet([...besideIt, ...filler(480, 28), ...caption, ...filler(480, 28, 330)], [picture])]).blocks.find((b) => b.kind === 'figure')?.box ?? [0, 0, 0, 0];
  assert.ok(at(column(Array.from({ length: 18 }, () => long.slice(0, 44)), 60, 720))[0] * 612 < 300, 'the letters of its panels stay whole');
  assert.ok(at(filler(720, 18))[0] * 612 > 310, 'and no ends of lines are in it');
});

test('the lower edge of a tinted abstract doesn\'t take in the introduction', () => {
  const abstract = column(Array.from({ length: 8 }, () => long), 60, 640);
  const opening = column(['Drops have been weighed for as long as there', ...Array.from({ length: 30 }, () => long.slice(0, 50))], 60, 520);
  const caption = column(['Figure 1. Drops on a cold glass plate, seen'], 330, 385);
  const doc = readPdfLayout([sheet(
    [item('On the weight of drops', 60, 720, 18), ...abstract, ...opening, ...caption, ...filler(360, 18, 330)],
    [{ x0: 9, y0: 540, x1: 603, y1: 655, image: false }, { x0: 9, y0: 540, x1: 603, y1: 552, image: false }, { x0: 335, y0: 400, x1: 540, y1: 535, image: true }],
  )]);
  assert.ok(doc.blocks.some((b) => b.text.includes('Drops have been weighed')), 'the text beside the figure is read');
  assert.ok((doc.blocks.find((b) => b.label === 'Figure 1')?.box?.[0] ?? 0) * 612 > 320);
});

test('two equations of which one reaches into the other are shown as one picture', () => {
  // Pictures, since "a c" and "b c" have no sign between them that would make them formulas
  const at = (y2: number) => readPdfLayout([sheet([...filler(720, 16),
    math('u', 90, 500), roman('=', 100, 500), roman('=', 112, 500), math('a', 124, 500), roman('(1)', 280, 500), math('j', 124, 488, 7),
    math('w', 90, y2), roman('=', 100, y2), roman('=', 112, y2), math('b', 124, y2), roman('(2)', 280, y2), math('k', 114, y2 + 12, 7), ...filler(y2 - 40, 14)])]).blocks.filter((b) => b.kind === 'equation').map((b) => b.label);
  assert.deepEqual(at(470), ['Equation (1)', 'Equation (2)']);
  assert.deepEqual(at(478), ['Equation (2)']);
});

test('an epsilon and accents of old arXiv papers are read', async () => {
  const signs = await readSheet([{ str: 'ǫ', x: 60, y: 700, font: 'CMMI10' }, { str: 'ǫ', x: 80, y: 700 }], [], {});
  assert.deepEqual(signs.items.map((it) => it.str), ['ϵ', 'ǫ'], 'the letter stays in a text');
  const accented = [glyph('˜', 12, 100, 10, 'CMR10', 5), glyph('R', 10, 100, 10, 'CMMI10', 7.6), glyph('4', 17.6, 103.6, 7, 'CMR7', 4)];
  assert.equal(layoutTex([...accented, glyph('=', 26, 100, 10, 'CMR10'), glyph('x', 38)], []), '\\tilde{R}^{4}=x');
  const accent = { ...roman('˜', 88, 700), width: 5 };
  const { blocks } = readPdfLayout([sheet([item('where', 60, 700), accent, { ...math('R', 86, 700), width: 7.6 }, item('is the radius of a drop at noon', 97, 700), ...filler(688, 14)])]);
  assert.match(blocks[0].text, /^where \$\\tilde\{R\}\$ is the radius/);
});

test('theorems in Latin Modern\'s italics are text', () => {
  const words = [item('Let', 60, 700, 10, 'LMRoman10-Italic'), { ...item('k', 77, 700, 10, 'LMMathItalic10-Regular'), width: 5.5 }, item('be the number of drops in all', 86, 700, 10, 'LMRoman10-Italic')];
  const { blocks } = readPdfLayout([sheet([...words, ...filler(688, 14)])]);
  assert.match(blocks[0].text, /^Let \$k\$ be the number of drops/);
});

test('an equation over a figure is no part of its picture', () => {
  const at = (y: number) => {
    const equation = [math('v', 110, y), roman('=', 120, y), math('a', 132, y), roman('+', 142, y), math('w', 154, y), roman('(8)', 484, y)];
    const text = (from: number, n: number) => column(Array.from({ length: n }, () => long.slice(0, 98)), 60, from);
    const caption = column(['Figure 1. Slow drops on glass, as seen', 'from above, and the lamp beside them.'], 100, 380, 9);
    const { blocks } = readPdfLayout([sheet([...text(720, 13), ...equation, ...caption, ...text(350, 18)], [{ x0: 60, y0: 395, x1: 480, y1: 512, image: true }])]);
    return blocks.filter((b) => b.kind === 'equation').map((b) => [b.label, b.tex]);
  };
  assert.deepEqual(at(535), [['Equation (8)', 'v=a+w']]);
  assert.deepEqual(at(522), [['Equation (8)', 'v=a+w']], 'also right above it');
});

test('an equation whose number is printed lower gets it', () => {
  const equation = [math('v', 90, 480), roman('=', 100, 480), math('a', 112, 480), roman('+', 122, 480), math('w', 134, 480)];
  const { blocks } = readPdfLayout([sheet([...filler(720, 18), ...equation, roman('(8)', 280, 460), ...filler(420, 18)])]);
  assert.deepEqual(blocks.filter((b) => b.kind === 'equation').map((b) => [b.label, b.tex]), [['Equation (8)', 'v=a+w']]);
});

test('a number under a long equation, which ends right of where the number begins, is no part of it', () => {
  const equation = [math('v', 60, 480), roman('=', 70, 480), math('a', 82, 480), roman('+', 160, 480), math('w', 286, 480)];
  const { blocks } = readPdfLayout([sheet([...filler(720, 18), ...equation, roman('(8b)', 275, 464), ...filler(440, 18)])]);
  assert.deepEqual(blocks.filter((b) => b.kind === 'equation').map((b) => [b.label, b.tex?.replace(/\\quad\s*/g, '')]), [['Equation (8b)', 'v=a+w']]);
});

test('a fraction in a sentence keeps its line together', () => {
  // The numerator is drawn right after the line, then what stands under the bar, set apart
  const at = (under: PdfTextItem[]) => readPdfLayout([sheet([
    ...filler(720, 4), item('so that', 60, 660), math('r', 96, 660), roman('=', 104, 660), { ...roman('1', 122, 664, 7), width: 4 }, ...under, item('holds for every drop.', 136, 660), ...filler(640, 18),
  ], [line(114, 132, 662.6)])]).blocks.filter((b) => b.kind === 'prose').map((b) => b.text).join('|');
  assert.match(at([{ ...roman('100', 115, 655, 7), width: 12 }]), /so that \$r=(?:\$ \$)?\\frac\{1\}\{100\}\$ holds for every drop\./);
});

test('a line with large brackets around its fractions stays text', () => {
  const bracket = (str: string, x: number) => ({ ...item(str, x, 657, 20.6), width: 6 });
  const small = (str: string, x: number, y: number) => ({ ...math(str, x, y, 7), width: 4 });
  const { blocks } = readPdfLayout([sheet([
    ...filler(720, 4), item('with', 60, 660), math('r', 84, 660), roman('=', 92, 660), bracket('(', 102), small('a', 110, 664), small('b', 110, 655), bracket(')', 117), item('being the size of every drop', 126, 660), ...filler(646, 18),
  ], [line(109, 115, 662.6)])]);
  assert.match(blocks[0].text, / being the size of every drop the sample/);
});

test('a fraction set hardly smaller than its line is one', () => {
  const { blocks } = readPdfLayout([sheet([
    ...filler(720, 4), math('p', 60, 660, 9), roman('=', 70, 660, 9), math('r', 82, 660, 9), { ...roman('≡', 90, 660, 9), width: 6 }, math('r', 98, 660, 9), { ...roman('=', 104, 660, 9), width: 10 }, { ...roman('1', 114, 665, 8), width: 4 }, { ...roman('2', 114, 655.5, 8), width: 4 }, { ...roman(' ', 118, 655.5, 8), width: 1 }, math('q', 119, 660, 9), item('holds for every drop.', 136, 660), ...filler(640, 18),
  ], [line(113.5, 118.5, 662.2)])]);
  assert.match(blocks.map((b) => b.text).join(' '), /r=\\frac\{1\}\{2\}(?:\$ \$)?q\$ holds/);
});

test('bold words in a formula are words', () => {
  const bold = [...'MeanDropSize'].map((str, i) => glyph(str, 20 + i * 5, 100, 10, 'CMBX10', 5));
  assert.equal(layoutTex([glyph('v', 0), glyph('=', 8, 100, 10, 'CMR10'), ...bold], []), 'v=\\textbf{Mean Drop Size}');
});

test('a sign over another one is one sign', async () => {
  const { items } = await readSheet([{ str: 'L', x: 60, y: 700 }, { str: '>', x: 70, y: 703, width: 7 }, { str: '∼', x: 70, y: 697, width: 7 }, { str: '5', x: 82, y: 700 }], [], {});
  assert.deepEqual(items.map((it) => it.str), ['L', '≳', '5']);
});

test('the integrals of the esint fonts are no accents', async () => {
  const { items } = await readSheet([{ str: 'ˆ', x: 60, y: 710, font: 'esint10' }, { str: 'z', x: 72, y: 700 }], [], {});
  assert.equal(items[0].str, '∫');
});
