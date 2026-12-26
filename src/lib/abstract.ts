import type { PaperDocument, PaperSegment } from '../types/paper';
import { hasMath } from './prose.ts';

const TITLE = /^(?:abstract|summary)\b/i;
/** What some papers print under their abstract, before the first section */
const NOT_ABSTRACT = /^(?:key\s?words|index terms|ccs concepts|reviewed on)\b/i;

/** An equation on a line of its own, as part of the sentence around it. One too long for that is said in words. */
const inLine = ({ latex, spokenText }: PaperSegment): string => {
  const written = `$${latex?.replace(/\s+/g, ' ').trim()}$`;
  return latex && hasMath(written) ? written : spokenText;
};

const isProse = (s: PaperSegment) => s.type === 'prose' && !s.isBoilerplate && !s.isFootnote;

/**
 * The whole abstract as it is printed, one entry for each paragraph. The paper's own `abstract` is only the first
 * of them, in the words made for the voice. It stands in where the text has no passage to take one from.
 */
export function abstractOf({ abstract, segments, isSample }: Pick<PaperDocument, 'abstract' | 'segments' | 'isSample'>): string[] {
  if (!abstract) return [];
  if (isSample) return [abstract];
  const title = segments.findIndex((s) => s.type === 'heading' && TITLE.test(s.displayText.trim()));
  const first = segments.findIndex((s, i) => i > title && isProse(s));
  if (first < 0) return [abstract];
  const next = segments.findIndex((s, i) => i > first && s.type === 'heading');
  // Without a title, it is the text above the first heading. Elsewhere one paragraph is all that is sure to belong to it.
  const isWhole = title >= 0 || (next > 0 && !segments.slice(0, first).some((s) => s.type === 'heading'));

  const paragraphs: string[] = [];
  let block: string | undefined;
  for (const s of segments.slice(first, next < 0 ? undefined : next)) {
    const goesOn = paragraphs.length > 0 && s.blockId !== undefined && s.blockId === block;
    if (s.type === 'equation' && isWhole) paragraphs.push([paragraphs.pop(), inLine(s)].join(' '));
    if (!isProse(s)) continue;
    if (NOT_ABSTRACT.test(s.displayText) || (paragraphs.length > 0 && !goesOn && !isWhole)) break;
    paragraphs.push(goesOn ? [paragraphs.pop(), s.displayText].join(' ') : s.displayText);
    block = s.blockId;
  }
  return paragraphs;
}
