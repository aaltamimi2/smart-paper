// Finds passages by the words in them: in the open paper, in the library, and in articles from outside.
import { captionOf, isTable, tableForModel, tablePassages } from '../../../server/tableText.js';
import type { ExchangeSource, PaperDocument, PaperSegment } from '../../types/paper';

export interface Passage {
  text: string;
  label: string;
  paperId?: string;
  title?: string;
  /** The segment's number in its paper */
  at?: number;
}

const COMMON = new Set('a about all an and any are as at be been between but by can could do does for from had has have how if in into is it its may more most not of on one or our over than that the their them then there these they this to under use used using very was we were what when where which while who why will with would'.split(' '));

export const wordsOf = (text: string): string[] =>
  (text.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => !COMMON.has(w) && (w.length > 1 || /\d/.test(w)))
    .map((w) => (w.length > 3 ? w.replace(/(?<=[^su])s$/, '') : w));

/** The passages that answer a question best by their words (BM25), best first */
export function findPassages(passages: Passage[], query: string, most: number): Passage[] {
  const asked = [...new Set(wordsOf(query))];
  const lists = passages.map((p) => wordsOf(`${p.label} ${p.text}`));
  const average = lists.reduce((sum, l) => sum + l.length, 0) / Math.max(1, lists.length) || 1;
  const scores = new Array<number>(passages.length).fill(0);
  for (const word of asked) {
    const counts = lists.map((l) => l.reduce((n, w) => n + (w === word ? 1 : 0), 0));
    const holding = counts.filter(Boolean).length;
    const rarity = Math.log(1 + (passages.length - holding + 0.5) / (holding + 0.5));
    counts.forEach((n, i) => {
      if (n) scores[i] += (rarity * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * lists[i].length) / average));
    });
  }
  return scores
    .map((score, i) => ({ score, i }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map((s) => passages[s.i]);
}

/** What a passage says, with formulas as LaTeX, tables with their cells and figures by their caption */
export function passageText(segment: PaperSegment): string {
  if (segment.type === 'equation' && segment.latex) return `${segment.equationLabel ?? 'Equation'}: $${segment.latex}$`;
  if (isTable(segment)) return tableForModel(segment);
  if (segment.type === 'figure') return captionOf(segment);
  return segment.displayText;
}

export const passageLabel = (segment: PaperSegment): string =>
  (segment.type === 'equation' && segment.equationLabel) || segment.figureLabel || segment.chapterTitle || '';

/** Long tables are cut, so that a search finds the part with the right rows */
const TABLE_LENGTH = 5000;

export const passagesOfPaper = (paper: PaperDocument): Passage[] =>
  paper.segments.flatMap((s, at) =>
    s.type === 'heading'
      ? []
      : (isTable(s) ? tablePassages(s, TABLE_LENGTH) : [passageText(s)]).map((text) => ({ text, label: passageLabel(s), paperId: paper.id, title: paper.title, at }))
  );

const MAX_PAPER = 240_000;

/** The whole paper as the model reads it. Each passage has its number in front. */
export function paperText(paper: PaperDocument): string {
  const says = (s: PaperSegment) => (s.table ? `${captionOf(s)} (Its values don't fit here. look_at_figure gives them.)` : passageText(s));
  // Tables get the room that the text leaves
  let room = MAX_PAPER - paper.segments.reduce((sum, s) => sum + says(s).length + 12, 0);
  let text = '';
  for (const [i, segment] of paper.segments.entries()) {
    const more = segment.table ? passageText(segment).length - says(segment).length : 0;
    const isWhole = Boolean(segment.table) && more <= room;
    if (isWhole) room -= more;
    const line = segment.type === 'heading' ? `\n## [${i}] ${segment.displayText}\n` : `[${i}] ${isWhole ? passageText(segment) : says(segment)}\n`;
    if (text.length + line.length > MAX_PAPER) return `${text}\n(The rest of the paper is too long to be shown here.)`;
    text += line;
  }
  return text;
}

const evenOut = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether words really stand in a text, whatever the spacing, dashes and quotation marks */
export function isQuoted(quote: string, text: string): boolean {
  const wanted = evenOut(quote);
  return wanted.length >= 8 && evenOut(text).includes(wanted);
}

/** A passage as a source that answers and notes can name */
export function sourceOf(passage: Passage, key: string, quote?: string): ExchangeSource {
  return {
    key,
    kind: 'passage',
    paperId: passage.paperId,
    title: passage.title ?? '',
    label: passage.label,
    ...(passage.at !== undefined ? { at: String(passage.at) } : {}),
    quote: quote ?? passage.text.slice(0, 600),
  };
}

/** Splits an article's markup, as arXiv (HTML) or PubMed Central (XML) publishes it, into paragraphs. */
export function readArticle(markup: string, kind: 'arxiv' | 'pmc'): Passage[] {
  const page = new DOMParser().parseFromString(markup, 'text/html');
  page.querySelectorAll('ref-list, .ltx_bibliography, script, style, annotation, annotation-xml, xref sup').forEach((e) => e.remove());
  const paragraphs = page.querySelectorAll(kind === 'arxiv' ? 'p.ltx_p, figcaption' : 'abstract p, body p, caption');
  return [...paragraphs].flatMap((p) => {
    // The PMC parser puts nested paragraphs in twice otherwise
    if (p.querySelector('p')) return [];
    const text = (p.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 60) return [];
    const section = p.closest(kind === 'arxiv' ? 'section' : 'sec');
    const heading = section?.querySelector(kind === 'arxiv' ? '.ltx_title' : 'title');
    return [{ text: text.slice(0, 1500), label: (heading?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) }];
  });
}
