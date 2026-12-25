import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument, PaperSegment } from '../../types/paper';
import { quoteBetween } from '../reader/notes.ts';
import { nextEdition, OtherPaperError } from './edition.ts';
import { findMoves } from './match.ts';
import { mover, through } from './moves.ts';
import { isReadingOld, READING_VERSION } from './version.ts';

type Part = Partial<PaperSegment> & { displayText: string };
const prose = (displayText: string, more: Partial<PaperSegment> = {}): Part => ({ type: 'prose', displayText, ...more });
const equation = (latex: string, label?: string): Part => ({ type: 'equation', displayText: latex, latex, ...(label ? { equationLabel: label } : {}), spokenText: `equation ${latex}` });
const figure = (n: number, caption: string): Part => ({ type: 'figure', displayText: caption, figureCaption: caption, figureLabel: `Figure ${n}`, assetKey: `figure_${n}` });

function paper(parts: Part[], more: Partial<PaperDocument> = {}): PaperDocument {
  const segments = parts.map((p, index) => ({
    id: `seg_${index}`, index, chapterId: '', chapterTitle: 'Results', pageNumber: 1, pageAssetKey: 'page_1', type: 'prose', spokenText: p.displayText, estimatedDurationMs: 1000, ...p,
  })) as PaperSegment[];
  return { id: 'p', ownerId: 'o', title: 'Salted gels', authors: '', venue: '', abstract: '', sourceType: 'pdf', sourceRef: 'a.pdf', pageCount: 2, status: 'ready', mathMode: 'professor', figureInterludes: false,
    chapters: [], symbolRegistry: [], pronunciationGlossary: [], segments, estimatedDurationMs: 1, progressSegmentIndex: 0, createdAt: 1, updatedAt: 1, ...more };
}

const A = 'Gels made in salt water hold their shape for longer than others.';
const B = 'The curves are indistinguishable during the first twenty hours of drying.';
const C = 'Bonds between strands account for most of the remaining difference in weight.';
const OLD = paper([
  prose('Downloaded from a journal on 3 May'),
  prose(`${A} We measured mole-`),
  prose('cules of 14:78 0:22 nm at every step.'),
  figure(1, 'Figure 1. Weight of the gels over time.'),
  prose(B),
  equation('B=k', '(1)'),
  prose(C),
]);
const NEW = paper([
  prose(`${A} We measured molecules of 14.78 ± 0.22 nm at every step.`),
  prose(B),
  figure(1, 'Figure 1. Weight of the gels over time, with and without salt.'),
  equation('B=\\frac{k}{\\theta}', '(1)'),
  prose(C),
]);
const words = (p: PaperDocument, place: unknown) => {
  const { from, to } = place as { from: [number, number]; to: [number, number] };
  return quoteBetween(p.segments, from, to);
};

test('A note is found again by its words, wherever they are now', () => {
  const to = mover(findMoves(OLD, NEW, 1));
  assert.equal(words(NEW, to.place({ from: [4, 0], to: [4, 11] })), B);
  assert.equal(words(NEW, to.place({ from: [6, 2], to: [6, 3] })), 'strands account');
  // Its words were broken over two passages, and some were read wrongly
  assert.equal(words(NEW, to.place({ from: [1, 12], to: [2, 7] })), 'We measured molecules of 14.78 ± 0.22 nm at every step.');
  // An equation that is written differently keeps its number
  assert.deepEqual(to.place({ from: [5, 0], to: [5, 0] }), { from: [3, 0], to: [3, 0] });
  assert.equal(words(NEW, to.place({ from: [3, 0], to: [3, 7] })), 'Figure 1. Weight of the gels over time,');
});

test('A note whose words are gone is not put anywhere', () => {
  const to = mover(findMoves(OLD, NEW, 1));
  assert.equal(to.place({ from: [0, 0], to: [0, 6] }), null);
  assert.equal(to.sectionOf({ from: [0, 0], to: [0, 6] }), 'Results');
});

test('The reading spot stays at its word', () => {
  const to = mover(findMoves(OLD, NEW, 1));
  assert.deepEqual(to.spot(4, 3), { segmentIndex: 1, word: 3, exact: true });
  assert.deepEqual(to.spot(1, 0), { segmentIndex: 0, word: 0, exact: true });
  // "at every step", after numbers that are read otherwise now
  assert.deepEqual(to.spot(2, 5), { segmentIndex: 0, word: 20, exact: true });
  // Words that are gone: the last ones before them that are still there
  assert.equal(to.spot(2, 2).segmentIndex, 0);
  assert.equal(to.spot(0, 0).segmentIndex, 0);
  // A paper that was read to its end still is
  const last = NEW.segments[4].spokenText.split(' ').length - 1;
  assert.deepEqual(to.spot(6, C.split(' ').length - 1), { segmentIndex: 4, word: last, exact: true });
  assert.deepEqual(to.position({ segmentIndex: 4, word: 3, at: 7, leftAt: { segmentIndex: 6, word: 1 }, page: { block: 'seg_6', offset: 0.5 } }), {
    segmentIndex: 1, word: 3, at: 7, edition: 2, leftAt: { segmentIndex: 4, word: 1 }, page: { block: 'seg_4', offset: 0.5 },
  });
});

test('The spot stays at its equation when others sound the same', () => {
  const SHOWN = 'This equation is shown on screen.';
  const between = [A, B, C].flatMap((text, i) => ['first', 'second', 'third'].map((nth) => prose(`In the ${nth} part of section ${i} we say: ${text}`)));
  const silent = (latex: string) => ({ ...equation(latex), spokenText: SHOWN });
  const old = paper([prose(A), silent('x=1'), ...between, prose(B), silent('y=2'), prose('where C is the weight of a gel.'), prose(C)]);

  // Only the last one is still not said, so the new text has the sentence once
  const last = paper([prose(A), { ...equation('x=1'), spokenText: 'x equals one.' }, ...between, prose(B), silent('y=2'), prose('where C is the weight of a gel.'), prose(C)]);
  const toLast = mover(findMoves(old, last, 1));
  assert.equal(toLast.spot(1, 0).segmentIndex, 1);
  assert.equal(toLast.spot(1, 4).segmentIndex, 1);
  assert.deepEqual(toLast.spot(12, 4), { segmentIndex: 12, word: 4, exact: true });

  // The words around it are in each text once, though at different places
  const first = paper([prose(A), silent('x=1'), prose('where C is the weight of a gel.'), ...between, prose(B), equation('y=2'), prose('where D is the weight of a gel.'), prose(C)]);
  const toFirst = mover(findMoves(old, first, 1));
  assert.equal(toFirst.spot(12, 3).segmentIndex, 13);

  // An equation that is gone leaves the spot beside it
  const gone = paper([prose(A), ...between, prose(B), silent('y=2'), prose(C)]);
  assert.equal(mover(findMoves(old, gone, 1)).spot(1, 3).segmentIndex, 0);
});

test('Parts that changed places, and parts that are no longer read aloud, are followed too', () => {
  const now = paper([prose(C), prose(A)], { unread: [{ afterSegmentIndex: 1, kind: 'reference', text: B }] });
  const to = mover(findMoves(paper([prose(A), prose(B), prose(C)]), now, 1));
  assert.equal(words(now, to.place({ from: [0, 0], to: [0, 11] })), A);
  assert.equal(words(now, to.place({ from: [2, 0], to: [2, 12] })), C);
  assert.deepEqual(to.place({ from: [1, 0], to: [1, 9] }), { block: 'unread_0' });
  const back = mover(findMoves(now, paper([prose(A), prose(B), prose(C)]), 2));
  assert.deepEqual(back.place({ block: 'unread_0' }), { from: [1, 0], to: [1, 10] });
  assert.equal(back.source('unread_0'), '1');
});

test('A place from two readings ago is followed through both', () => {
  const both = through([mover(findMoves(OLD, NEW, 1)), mover(findMoves(NEW, OLD, 2))]);
  assert.deepEqual(both.spot(4, 3), { segmentIndex: 4, word: 3, exact: true });
  assert.deepEqual(both.place({ from: [4, 0], to: [4, 4] }), { from: [4, 0], to: [4, 4] });
  assert.equal(both.place({ from: [0, 0], to: [0, 6] }), null);
  assert.equal(both.position({ segmentIndex: 4, word: 3, at: 7 }).edition, 3);
});

test('A passage that says the same keeps its recording, and no other gets it', () => {
  const { paper: next, pictures } = nextEdition(OLD, NEW, [{ ownerId: 'o', paperId: 'x', assetKey: 'figure_1', kind: 'figure', pageNumber: 1, dataUrl: '', width: 1, height: 1, createdAt: 1 }]);
  assert.deepEqual(next.segments.map((s) => s.id), ['seg_0_e2', 'seg_4', 'seg_2_e2', 'seg_3_e2', 'seg_6']);
  assert.equal(next.edition, 2);
  assert.equal(next.segments[2].assetKey, 'figure_1_e2');
  assert.deepEqual([pictures[0].paperId, pictures[0].assetKey], ['p', 'figure_1_e2']);
  const again = nextEdition(next, OLD, []).paper;
  const before = new Set(next.segments.map((s) => s.id));
  for (const s of again.segments) assert(!before.has(s.id) || next.segments.find((n) => n.id === s.id)!.spokenText === s.spokenText, s.id);
  assert(!again.segments.some((s) => s.id === 'seg_0'));
});

test('Another paper is not taken for this one', () => {
  const other = paper([prose('Transformers rely on attention alone and dispense with recurrence and convolutions entirely.'), prose('We trained on eight graphics cards for three days and a half.')]);
  assert.throws(() => nextEdition(OLD, other, []), OtherPaperError);
});

test('A reading is old when it was made before versions were kept, or by an earlier one', () => {
  assert(isReadingOld(OLD));
  assert(!isReadingOld({ ...OLD, readBy: { from: 'pdf', version: READING_VERSION.pdf } }));
  assert(isReadingOld({ ...OLD, readBy: { from: 'pdf', version: READING_VERSION.pdf - 1 } }));
  assert(!isReadingOld({ ...OLD, isSample: true }));
});
