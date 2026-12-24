import type { PaperDocument } from '../../types/paper';
import type { PlacedSegment } from '../reader/document.ts';
import { spokenWords } from '../reader/wordMap.ts';

/**
 * For each passage, the figure to keep beside the text while it is read: the last one its paragraph
 * mentioned, equations inside the paragraph included. A figure's own passage has none, because the
 * figure is on the page there.
 */
export function figuresBeside(paper: Pick<PaperDocument, 'segments'>): (PlacedSegment | undefined)[] {
  const figures = new Map<string, PlacedSegment>();
  paper.segments.forEach((segment, index) => {
    if ((segment.type === 'figure' || segment.type === 'table') && segment.assetKey) figures.set(segment.assetKey, { segment, index });
  });
  let beside: PlacedSegment | undefined;
  let paragraph: string | undefined;
  return paper.segments.map((s) => {
    if (s.type === 'equation') return beside;
    if (s.type !== 'prose') return (beside = undefined);
    const sameParagraph = s.continuesBlock || (s.blockId && s.blockId === paragraph);
    paragraph = s.blockId;
    const mentioned = s.referencedFigureKey ? figures.get(s.referencedFigureKey) : undefined;
    return (beside = mentioned ?? (sameParagraph ? beside : undefined));
  });
}

/** Words of a passage, from its first to the one after its last, that are read with a figure on the stage. */
export interface FigureScene {
  from: number;
  to: number;
  figure: PlacedSegment;
}

const MENTION = /\b(fig(?:ure|s)?|tab(?:le)?)s?\.?\s+([a-z]?\d+)/gi;
/** Shorter than this, a figure would be gone before it is seen, and so would the text between two of them */
const LEAST_WORDS = 9;
const ENDS_SENTENCE = /[.?!]["”’)\]]*$/;
const ABBREVIATION = /^\W*(?:figs?|tabs?|eqs?|refs?|secs?|al|e\.g|i\.e|cf|vs|approx|[a-z])\.$/i;

/**
 * For each passage, when the full screen shows a figure in place of the text: through every sentence
 * that names it, and while its own caption is read. It depends only on the words, so stopping, jumping
 * and coming back always find the same picture.
 */
export function figureScenes(paper: Pick<PaperDocument, 'segments'>): FigureScene[][] {
  const named = new Map<string, PlacedSegment>();
  const nameOf = (kind: string, number: string) => `${kind[0].toLowerCase()}${number.toLowerCase()}`;
  paper.segments.forEach((segment, index) => {
    if ((segment.type !== 'figure' && segment.type !== 'table') || !segment.assetKey) return;
    const [label] = (segment.figureLabel ?? '').matchAll(MENTION);
    if (label && !named.has(nameOf(label[1], label[2]))) named.set(nameOf(label[1], label[2]), { segment, index });
  });

  return paper.segments.map((segment, index) => {
    if (segment.type === 'figure' || segment.type === 'table') {
      return segment.assetKey ? [{ from: 0, to: Infinity, figure: { segment, index } }] : [];
    }
    if (segment.type !== 'prose') return [];
    const words = spokenWords(segment.spokenText);
    const scenes: FigureScene[] = [];
    let from = 0;
    words.forEach((word, i) => {
      const isEnd = i === words.length - 1 || (ENDS_SENTENCE.test(word) && !ABBREVIATION.test(word));
      if (!isEnd) return;
      const last = scenes[scenes.length - 1];
      const [mention] = [...words.slice(from, i + 1).join(' ').matchAll(MENTION)].flatMap((m) => named.get(nameOf(m[1], m[2])) ?? []);
      const isShort = last && last.to === from && last.to - last.from < LEAST_WORDS;
      if (mention && last?.figure === mention && from - last.to < LEAST_WORDS) last.to = i + 1;
      else if (mention) scenes.push({ from, to: i + 1, figure: mention });
      else if (isShort) last.to = i + 1;
      from = i + 1;
    });
    return scenes;
  });
}
