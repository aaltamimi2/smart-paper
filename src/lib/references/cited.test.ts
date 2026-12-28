import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../../types/paper';
import { tokenizeDisplay } from '../reader/wordMap.ts';
import { sentencesHtml, textHtml } from '../reader/render.ts';
import { keyOf, linksOf, referencesOf, type Span } from './cited.ts';
import { linkText, linkTokens } from './linkHtml.ts';
import { libraryFinder, nameOf } from './shelf.ts';

const prose = (displayText: string) => ({ type: 'prose', displayText }) as PaperSegment;
const figure = (figureLabel: string, type = 'figure') => ({ type, figureLabel, displayText: `${figureLabel}. A caption.`, figureCaption: `${figureLabel}. A caption.` }) as PaperSegment;
const list = (...entries: string[]) => entries.map((text) => ({ kind: 'reference' as const, text, afterSegmentIndex: 0 }));
const numbered = (count: number, write = (n: number) => `[${n}]`) => list(...Array.from({ length: count }, (_, i) => `${write(i + 1)} A. Author, Work ${i + 1}, J. Mem. ${2000 + i}.`));

/** What a paper's texts lead to: the words, with the numbers of the entries or "fig" */
function read(texts: string[], unread: ReturnType<typeof list>, figures: PaperSegment[] = []) {
  const segments = [...texts.map(prose), ...figures];
  const { spansIn } = linksOf({ segments, unread });
  const show = (text: string) => (s: Span) => `${text.slice(s.from, s.to)}>${'refs' in s ? s.refs.map((r) => r + 1).join('+') : `fig@${s.float - texts.length}`}`;
  return texts.map((t) => spansIn(t).map(show(t)));
}

test('numbers in square brackets lead to their entries, one by one, and a range to all of it', () => {
  assert.deepEqual(read(['As shown [1, 3–5] and [2; 6].', 'On the interval [0, 1] with [9, 12].'], numbered(6)), [['1>1', '3–5>3+4+5', '2>2', '6>6'], []]);
  assert.deepEqual(read(['See [RWC+19] and [Ho, 2020].', '[Lee21, Sec. 2]'], list('[RWC+19] R. Wu, One, 2019.', '[Lee21] K. Lee, Two, 2021.')), [['RWC+19>1'], ['Lee21>2']]);
});

test('raised numbers are sources, and powers, units and isotopes are not', () => {
  const texts = ['Lipids mix.^1,2 They sort,^3–5 as seen.^6', 'An area of 5 nm^2 and 10^5 steps, r^3 and ^13C.'];
  assert.deepEqual(read(texts, numbered(6, (n) => `(${n})`)), [['^1,2>1+2', '^3–5>3+4+5', '^6>6'], []]);
});

test('round brackets are sources only in a paper that cites so, and never the number of an equation', () => {
  const texts = ['Lipids mix (1, 2) and sort (3).', 'From Eq. (2) and the steps (1) of it follows (4).'];
  assert.deepEqual(read(texts, numbered(4, (n) => `${n}.`)), [['1>1', '2>2', '3>3'], ['4>4']]);
  assert.deepEqual(read(['See [1], [2] and [3].', 'It holds (2) here.'], numbered(3)), [['1>1', '2>2', '3>3'], []]);
});

test('authors with a year lead to their entry, and two papers of a year are told apart by their letter', () => {
  const entries = list('Marrink SJ, Risselada HJ (2007a) The MARTINI force field.', 'Marrink SJ, Tieleman DP (2007b) Perspective.', 'van der Berg K (1999) Drops.', 'García J, Ito K, Poe E. Rafts. J Mem 2012;3:4.');
  const texts = ['Marrink et al. (2007a) and García et al., 2012 (Marrink et al., 2007a, b; van der Berg, 1999).', 'Smith (2007) said so in 2012.'];
  assert.deepEqual(read(texts, entries), [['Marrink et al. (2007a)>1', 'García et al., 2012>4', 'Marrink et al., 2007a>1', 'b>2', 'van der Berg, 1999>3'], []]);
});

test('figures and tables lead to where they stand, with their parts, and a caption not to itself', () => {
  const figures = [figure('Figure 1'), figure('Figure 2'), figure('Table 1', 'table'), figure('Supplementary Figure 1')];
  assert.deepEqual(read(['Fig. 2a shows it, as do Figs. 1 and 2 (Table 1, Fig. S1). Fig. 7 is not here.'], [], figures), [['Fig. 2a>fig@1', 'Figs. 1>fig@0', '2>fig@1', 'Table 1>fig@2', 'Fig. S1>fig@3']]);
  const { spansIn } = linksOf({ segments: figures, unread: [] });
  assert.equal(spansIn('Figure 1. Like Figure 2.', 0).length, 1);
});

test('what is known of an entry stays with it when its number or its signs change', () => {
  const [before, after, other] = referencesOf({ unread: list('[1] Müller, K. Lipid “rafts”, 2001.', '[2] Muller K, Lipid rafts 2001', '[3] Muller K, Lipid rafts 2002') });
  assert.equal(keyOf(before), keyOf(after));
  assert.notEqual(keyOf(after), keyOf(other));
  assert.deepEqual([nameOf(before), nameOf({ ...before, label: '' })], ['1', 'Müller 2001']);
});

test('the links are put into the words, also beside formulas, and nothing else on the page changes', () => {
  const text = 'With $x^2$ [1, 2], Lee et al. (2020) saw <it>. Done.^3';
  const at = (words: string, refs: number[]) => ({ from: text.indexOf(words), to: text.indexOf(words) + words.length, refs, group: refs });
  const spans = [at('1', [0]), at('2]', [1]), at('Lee et al. (2020)', [2]), at('^3', [3])].map((s, i) => (i === 1 ? { ...s, from: text.indexOf(', 2]') + 2, to: text.indexOf(', 2]') + 3 } : s));
  spans[0] = { ...spans[0], from: text.indexOf('[1') + 1, to: text.indexOf('[1') + 2 };
  const plain = tokenizeDisplay(text);
  const { tokens, finish } = linkTokens(text, plain, spans);
  const html = finish(sentencesHtml(tokens, true));
  const withoutLinks = html.replace(/<span class="rd-cite"[^>]*>(.*?)<\/span>/g, '$1');
  assert.equal(withoutLinks, sentencesHtml(plain, true));
  assert.deepEqual([...html.matchAll(/<span class="rd-cite"([^>]*)>(.*?)<\/span>/g)].map((m) => [m[2], m[1].match(/data-refs="(.*?)"/)?.[1], /tabindex/.test(m[1])]), [
    ['1', '0', true],
    ['2', '1', true],
    ['Lee', '2', true],
    ['et', '2', false],
    ['al.', '2', false],
    ['(2020)', '2', false],
    ['<sup>3</sup>', '3', true],
  ]);
  assert.match(linkText(text, spans, textHtml), /<span class="rd-cite"[^>]*>Lee et al\. \(2020\)<\/span>/);
});

test('an entry finds its paper in the library by the title in it or its arXiv number', () => {
  const paper = (id: string, title: string, sourceRef = `${id}.pdf`) => ({ id, title, authors: '', sourceRef, segments: [], unread: [] }) as never;
  const find = libraryFinder([paper('a', 'The MARTINI Force Field: Coarse Grained Model'), paper('b', 'Lipids'), paper('c', 'Another name', '2101.00001v2')]);
  const [one, two, three] = referencesOf({ unread: list('Marrink SJ. The MARTINI force field: coarse-grained model. JPCB 2007.', 'Lee K. Lipids and drops. 2001.', 'Wu. New name. arXiv:2101.00001, 2021.') });
  assert.deepEqual([one, two, three].map((r) => find(r)?.id), ['a', undefined, 'c']);
});

test('entries that the end of a page cut in two are one again, under the key of their first part', () => {
  const entries = [
    'ABEL , A., CONRAD , F. M. & LEE , J. C.',
    '(1987). Drops in water. J Mem 90, 23–24.',
    'BROWN , B. M. (1998). Binding of drops.',
    'Journal of Drops 76, 26–33.',
    'HOLM , H. (unpublished data).',
    'VAN DER POE , H. (2001). Oil and wine. J Mem 1, 2.',
    'WU, K. (2004). Nets. J Mem 3, 4.',
    'YOUNG, P. (2005). More nets. J Mem 5, 6.',
  ];
  const list = (texts: string[]) => texts.map((text) => ({ kind: 'reference' as const, text, afterSegmentIndex: 0 }));
  const more = Array.from({ length: 6 }, (_, i) => `ZIMM, B. (${2006 + i}). Chains, part ${i}. J Mem 9, 1.`);
  const refs = referencesOf({ unread: list([...entries, ...more]) });
  assert.deepEqual(refs.map((r) => r.index), Array.from({ length: 12 }, (_, i) => i));
  assert.equal(refs[0].text, `${entries[0]} ${entries[1]}`);
  assert.equal(refs[1].text, `${entries[2]} ${entries[3]}`);
  assert.deepEqual([refs[1].block, refs[1].more], ['unread_2', ['unread_3']]);
  assert.equal(keyOf(refs[1]), keyOf({ text: entries[2] }), 'what is known of it stays');
  assert.equal(refs[2].text, entries[4]);
  // Not in a list that has another form
  const plain = ['Lee K. Drops. J Mem 2001;1:2.', 'Journal of Drops 76, 26–33.', 'Wu M. Nets. 2004.'];
  assert.equal(referencesOf({ unread: list(plain) }).length, 3);
  assert.equal(referencesOf({ unread: list(['[1] Lee, K. (2001). Drops.', '[2] J Mem 1, 2.', '[3] Wu, M. (2004). Nets.']) }).length, 3);
});
