import type { PagePlace, PaperDocument, PaperSegment, UnreadText } from '../../types/paper';

/** A segment and its place in the script */
export interface PlacedSegment {
  segment: PaperSegment;
  index: number;
}

/** One block on the page. A paragraph can hold several segments. */
export type ReaderBlock =
  | { kind: 'paragraph'; key: string; segments: PlacedSegment[]; isAbstract: boolean; isFootnote: boolean; continues: boolean }
  | { kind: 'heading'; key: string; placed: PlacedSegment; level: 1 | 2 | 3; isTitle: boolean }
  | { kind: 'equation' | 'figure' | 'table'; key: string; placed: PlacedSegment }
  | { kind: 'unread'; key: string; block: UnreadText };

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Turns the flat script into the paper's blocks, in order, with the parts that are not read aloud. */
export function buildReaderBlocks(paper: PaperDocument): ReaderBlock[] {
  const blocks: ReaderBlock[] = [];
  const unread = [...(paper.unread ?? [])].sort((a, b) => a.afterSegmentIndex - b.afterSegmentIndex);
  let nextUnread = 0;
  const addUnread = (upTo: number) => {
    while (nextUnread < unread.length && unread[nextUnread].afterSegmentIndex <= upTo) {
      blocks.push({ kind: 'unread', key: `unread_${nextUnread}`, block: unread[nextUnread] });
      nextUnread += 1;
    }
  };
  addUnread(-1);
  const hasHeadings = paper.segments.some((s) => s.type === 'heading');

  paper.segments.forEach((segment, index) => {
    const placed = { segment, index };
    // Scripts that don't read the headings still name each passage's section
    if (!hasHeadings && segment.chapterTitle && segment.chapterTitle !== paper.segments[index - 1]?.chapterTitle) {
      const block: UnreadText = { afterSegmentIndex: index - 1, kind: 'heading', text: segment.chapterTitle };
      blocks.push({ kind: 'unread', key: `section_${segment.id}`, block });
    }
    const last = blocks[blocks.length - 1];
    if (segment.type === 'heading') {
      const isTitle = index === 0 && plain(segment.displayText) === plain(paper.title);
      blocks.push({ kind: 'heading', key: segment.id, placed, level: headingLevel(segment), isTitle });
    } else if (segment.type === 'prose') {
      const sameParagraph =
        last?.kind === 'paragraph' && segment.blockId && last.segments[0].segment.blockId === segment.blockId;
      if (sameParagraph) last.segments.push(placed);
      else {
        blocks.push({
          kind: 'paragraph',
          key: segment.id,
          segments: [placed],
          isAbstract: /^abstract$/i.test(segment.chapterTitle.trim()),
          isFootnote: Boolean(segment.isFootnote),
          continues: Boolean(segment.continuesBlock),
        });
      }
    } else {
      blocks.push({ kind: segment.type, key: segment.id, placed });
    }
    addUnread(index);
  });
  addUnread(Infinity);
  return blocks;
}

const blocksOf = new WeakMap<PaperDocument, ReaderBlock[]>();

/** The passage at a place on the page: what is read aloud there, or else what comes after it. */
export function passageAt(paper: PaperDocument, page: PagePlace): number | null {
  // Asked for again and again while the page scrolls
  const blocks = blocksOf.get(paper) ?? buildReaderBlocks(paper);
  blocksOf.set(paper, blocks);
  let at = blocks.findIndex((b) => b.key === page.block);
  if (at === -1) return null;
  // Between two blocks, the lower one is at the top of the view
  if (page.offset >= 1 && at < blocks.length - 1) at += 1;
  const block = blocks[at];
  if (block.kind === 'unread') return Math.min(paper.segments.length - 1, block.block.afterSegmentIndex + 1);
  if (block.kind !== 'paragraph') return block.placed.index;
  const lengths = block.segments.map((s) => s.segment.displayText.length);
  let left = Math.max(0, blocks[at].key === page.block ? page.offset : 0) * lengths.reduce((a, b) => a + b, 0);
  const within = lengths.findIndex((length) => (left -= length) < 0);
  return block.segments[Math.max(0, within)].index;
}

/** Uses the section number when the script doesn't give a level: "3.2.1 ..." is level 3. */
export function headingLevel(segment: PaperSegment): 1 | 2 | 3 {
  const dots = /^(?:\d+|[A-Z])((?:\.\d+)*)\.?\s/.exec(segment.displayText)?.[1].split('.').length ?? 1;
  return Math.min(3, Math.max(1, segment.headingLevel ?? dots)) as 1 | 2 | 3;
}

export const figureName = (segment: PaperSegment): string => segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure');

/** The number printed beside an equation */
export const equationNumber = (segment: PaperSegment): string | undefined => /\(([^)]+)\)\s*$/.exec(segment.equationLabel ?? '')?.[1];

/** The caption as printed, starting with its label. */
export const isFloat = (s: PaperSegment) => s.type === 'figure' || s.type === 'table';

export function captionText(segment: PaperSegment): string {
  const caption = (segment.figureCaption || segment.displayText).trim();
  const label = segment.figureLabel?.trim();
  // "Fig. 2." and "SI Figure 2" already carry the label's number
  const number = label?.match(/\d[\d.]*\w?$/)?.[0];
  const printed = caption.match(/^(?:(?:supplementary|supporting|extended data|e?si)\s+)?(?:fig(?:ure|s)?|tab(?:le)?)\b\.?\s*(?:S|E)?(\d[\d.]*\w?)/i)?.[1].replace(/\.$/, '');
  if (number && printed === number) return caption;
  return !label || plain(caption).startsWith(plain(label)) ? caption : `${label}: ${caption}`;
}
