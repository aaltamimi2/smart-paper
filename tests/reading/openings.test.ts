// How a paper starts: its title, its authors, the abstract and the first letter of the text.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import type { PdfTextItem } from '../../src/lib/reading/pdfLines.ts';
import { column, item, long, page } from './support.ts';

const lines = (n: number, chars = 98) => Array.from({ length: n }, (_, i) => (i === n - 1 ? 'the glass by noon.' : long.slice(0, chars)));
const face = (items: PdfTextItem[], font: string) => items.map((it) => ({ ...it, font }));
const shown = (doc: ReturnType<typeof readPdfLayout>) => doc.blocks.map((b) => `${b.kind}: ${b.text}`);
const title = item('How Drops of Honey Settle in Warm Water', 60, 720, 18, 'Body-Bold');
const authors = item('Ada Example and Bo Sample', 60, 695, 10);

test('a wide space after "ABSTRACT" does not cost the abstract its first line', () => {
  const opens = (label: string, first: string, y: number) => [item(label, 60, y), item(first, 60 + label.length * 4.5 + 18, y), ...column(['the glass, and each of them kept its shape for a day and a night while the water around it was moving', 'and then settled.'], 60, y - 12)];
  const doc = readPdfLayout([page([title, authors, ...opens('ABSTRACT', 'Drops of honey sink in warm water as long as nobody moves', 640), ...opens('STATEMENT OF SIGNIFICANCE', 'Honey is slow, and nobody knows what holds', 590), ...column(lines(30), 60, 520)]), page(column(lines(40), 60, 700), 2)]);
  const [label, abstract, second, significance] = shown(doc);
  assert.equal(label, 'heading: ABSTRACT');
  assert.match(abstract, /^prose: Drops of honey sink .* moves the glass, and each .* settled\.$/);
  assert.equal(second, 'heading: STATEMENT OF SIGNIFICANCE');
  assert.match(significance, /^prose: Honey is slow, .* holds the glass, and each/);
});

test('"Abstract" at the start of its first sentence becomes a heading, but no other first word', () => {
  const start = (first: PdfTextItem[]) => shown(readPdfLayout([page([title, authors, ...first, ...column(lines(6), 60, 628), item('Introduction', 60, 530, 12, 'Body-Bold'), ...column(lines(30), 60, 512)])]));
  assert.match(start([item('ABSTRACT Honey sinks in warm water as long as nobody moves the glass it is in', 60, 640)]).slice(0, 2).join(), /^heading: Abstract,prose: Honey sinks/);
  assert.match(start([item('Abstract', 60, 640, 10, 'Body-Bold'), item('Honey sinks in warm water as long as nobody moves the glass it is in', 100, 640)]).slice(0, 2).join(), /^heading: Abstract,prose: Honey sinks/);
  assert.match(start([item('Abstract Machines sink in warm water as long as nobody moves the glass they are in', 60, 640)])[0], /^prose: Abstract Machines sink/);
});

test('the lines of an abstract beside its picture are no headings', () => {
  const abstract = ['ABSTRACT: Honey sinks in warm water as long as nobody', 'moves the glass it is in. Each drop was held until every', 'part of it had settled and the reading was steady again,', 'which took a day and a night for the largest of the drops'];
  const headings = ['INTRODUCTION', 'METHODS', 'RESULTS'].flatMap((t, i) => [item(t, 60, 500 - i * 150), ...column(lines(9), 60, 480 - i * 150)]);
  const doc = readPdfLayout([page([title, authors, ...face(column([...abstract, ...lines(4)], 60, 640), 'Other-Regular'), ...headings]), page(column(lines(40), 60, 700), 2)]);
  assert.deepEqual(shown(doc).slice(0, 2).map((t) => t.slice(0, 26)), ['heading: Abstract', 'prose: Honey sinks in warm']);
});

test('names with their marks above an abstract without a title are not read, and its first line is', () => {
  const names = [item('Ada Example', 60, 690, 11), item('1', 110, 694, 8), item(', Cy D. Test', 116, 690, 11), item('1', 200, 694, 8), item('& Bo Sample', 206, 690, 11), item('1', 290, 694, 8), item('✉', 294, 694, 11, 'Signs')];
  const abstract = face(column(['Drop Settling Factor 1 (Dsf1) is a part of the honey', ...lines(7, 80)], 60, 640), 'Other-Regular');
  const address = item('1 Department of Slow Liquids in the north of the country', 60, 90, 7);
  const doc = readPdfLayout([page([title, ...names, ...abstract, address]), page(column(lines(40), 60, 700), 2), page(column(lines(40), 60, 700), 3)]);
  const [label, first] = shown(doc);
  assert.equal(label, 'heading: Abstract');
  assert.match(first, /^prose: Drop Settling Factor 1 \(Dsf1\) is a part of the honey the sample/);
  assert.ok(!shown(doc).some((t) => /Sample|✉/.test(t)));
  assert.equal(doc.authors, 'Ada Example, Cy D. Test, Bo Sample');
});

test('the large first letter of a text belongs to its first line, and the lines beside it stay apart', () => {
  const text = [item('H', 60, 636, 40), ...column(['oney is slower than water, and its drops are held by each', 'other as long as the glass is warm and nobody touches it'], 82, 656), item('until noon', 82, 632), { ...item('1,2', 127.5, 635, 7), width: 9 }, item('. The drops then settle.', 137, 632), ...column(lines(20), 60, 620)];
  const doc = readPdfLayout([page([title, authors, item('Introduction', 60, 680, 12, 'Body-Bold'), ...text]), page(column(lines(40), 60, 700), 2)]);
  assert.match(shown(doc)[1], /^prose: Honey is slower than water, and its drops are held by each other as long as .* touches it until noon\^1,2\. The drops then settle\./);
  assert.equal(doc.audit.unaccounted, 0);
});

test('a list of contents with the page numbers of a volume is not read', () => {
  const entry = (text: string, n: number, x: number, y: number) => face([item(text, x, y, 9), item(String(n), x + 220, y, 9)], 'Sans-Regular');
  const contents = [item('CONTENTS', 60, 500, 10.5, 'Sans-Bold'), ...['1. Honey', '2. Water', '2.1. Warm Water', '2.2. Cold Water', '2.3. Drops in Glasses That Nobody'].flatMap((t, i) => entry(t, 6184 + i, 60, 480 - i * 11).slice(0, i === 4 ? 1 : 2)), ...entry('Moves', 6190, 80, 425), ...['3. Glass', '3.1. Clean Glass', '3.2. Old Glass'].flatMap((t, i) => entry(t, 6192 + i, 320, 483 - i * 11))];
  const two = (y: number, n: number) => [...column(lines(n, 50), 60, y), ...column(lines(n, 50), 320, y)];
  const doc = readPdfLayout([page([title, authors, item('Abstract', 60, 660, 11, 'Body-Bold'), ...column(lines(8), 60, 640), ...contents]), page([...entry('4. Outlook', 6208, 60, 700), item('1. HONEY', 60, 670, 10.5, 'Sans-Bold'), ...column(lines(43, 50), 60, 654), ...column(lines(47, 50), 320, 700)], 2), page(two(730, 50), 3), page(two(730, 50), 4)]);
  assert.deepEqual(shown(doc).filter((t) => t.startsWith('heading')), ['heading: Abstract', 'heading: 1. HONEY']);
  assert.ok(!shown(doc).some((t) => /61\d\d|62\d\d|Moves|Outlook/.test(t)));
});

test('a title broken at its hyphen is put together, and letters of a logo do not hide the author', () => {
  const doc = readPdfLayout([page([
    item('of', 172, 760, 9),
    item('Slow Drops of Honey and Coarse-', 40, 715, 18, 'Body-Bold'), item('grained Water', 40, 694, 18, 'Body-Bold'),
    item('Ada B. Example', 40, 668, 10, 'Body-Bold'),
    item('Department of Slow Liquids, University of Nowhere, somewhere in the north of the country', 180, 640, 8),
    ...column(['Citation: Example,', 'A. B. Slow Drops.', 'Received: 1 May', 'Accepted: 3 May'], 40, 420, 7),
    item('Abstract: Honey sinks in warm water as long as nobody moves the glass it was in', 180, 610, 10), ...column(lines(10, 86), 180, 598), item('1. Introduction', 180, 450, 10, 'Body-Bold'), ...column(lines(20, 86), 180, 434),
  ]), page(column(lines(40, 86), 180, 700), 2)]);
  assert.equal(doc.title, 'Slow Drops of Honey and Coarse-grained Water');
  assert.equal(doc.authors, 'Ada B. Example');
});

test('a bold title ends where its text starts, also in a paper with two of them and with "fi" in a font of its own', () => {
  const bold = 'AdvB.B';
  const part = (y: number, top: PdfTextItem[], end: PdfTextItem[]) => [...top, ...end, ...column(lines(12), 60, y - 24)];
  const doc = readPdfLayout([page([title, authors, item('Introduction', 60, 680, 12, 'Body-Bold'), ...column(lines(4), 60, 660),
    ...part(590, [item('Drops of honey sink with a de', 60, 590, 10, bold), item('fi', 190.5, 590, 10, `${bold}+fb`), item('nite speed in every glass of warm water', 199.5, 590, 10, bold)], [item('that nobody moves', 60, 578, 10, bold), item('. A', 136.5, 578), item(' ', 150, 578), { ...item('fi', 153, 578, 10, 'Body-Regular+fb'), width: 9 }, item('ner drop is as slow as any other in the glass', 162, 578)]),
    ...part(400, [], [item('Honey is slower than water', 60, 388, 10, bold), item('. The slowest drops took a day', 177, 388)])]), page(column(lines(40), 60, 700), 2)]);
  assert.deepEqual(shown(doc).filter((t) => t.startsWith('heading')).slice(1), ['heading: Drops of honey sink with a definite speed in every glass of warm water that nobody moves', 'heading: Honey is slower than water']);
  assert.ok(shown(doc).some((t) => t.startsWith('prose: A finer drop is as slow')));
  assert.ok(shown(doc).some((t) => t.startsWith('prose: The slowest drops took a day')));
});
