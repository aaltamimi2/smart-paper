import type { PaperDocument } from '../../types/paper';
import type { PlacedSegment } from '../reader/document.ts';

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
