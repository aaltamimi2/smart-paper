import { useEffect, useState, type RefObject } from 'react';
import { NotebookPen } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { MAX_QUOTE, quoteBetween, shownSentenceAt } from '../../lib/reader/notes';
import type { NoteDraft } from '../../lib/useNotebook';

/** Lines are looked for so far above and below the pointer, in steps smaller than a line. */
const REACH_PX = 480;
const STEP_PX = 9;
const ON_SHEET = [0.9, 0.86, 0.8, 0.7, 0.6, 0.45, 0.35, 0.25, 0.15, 0.1];

/** What stands nearest to a height of the window, for the title and the gaps between lines and paragraphs. */
function nearestLine(page: HTMLElement, paper: PaperDocument, y: number): NoteDraft | null {
  for (let off = 0; off <= REACH_PX; off += STEP_PX) {
    const found = lineAt(page, paper, y - off) ?? (off ? lineAt(page, paper, y + off) : null);
    if (found) return found;
  }
  return null;
}

/** The sentence, equation, caption or reference on the page's line at a height of the window. */
function lineAt(page: HTMLElement, paper: PaperDocument, y: number): NoteDraft | null {
  const text = page.querySelector('.pl-stack, .rd-p')?.getBoundingClientRect();
  if (!text) return null;
  // The end of the line is nearest to the margin. A short last line has its words further to the left.
  // On a PDF's page there is nothing between its columns and beside them.
  for (const share of page.matches('.pl-page') ? ON_SHEET : [0.96, 0.75, 0.5, 0.25, 0.04]) {
    const found = document.elementsFromPoint(text.left + text.width * share, y);
    const run = found.find((el) => el.closest('.rd-page') === page && el.closest('[data-segment]'))?.closest<HTMLElement>('[data-segment]');
    if (run) {
      const sentence = found.map((el) => el.closest<HTMLElement>('.rd-sentence')).find(Boolean);
      const place = shownSentenceAt(paper.segments, Number(run.dataset.segment), Number(sentence?.dataset.s ?? 0));
      return { quote: quoteBetween(paper.segments, place.from, place.to), note: '', place };
    }
    const block = found.map((el) => el.closest<HTMLElement>('p[data-block]')).find((el) => el && page.contains(el));
    if (block?.dataset.block?.startsWith('unread_')) {
      return { quote: (block.textContent ?? '').slice(0, MAX_QUOTE), note: '', place: { block: block.dataset.block } };
    }
  }
  return null;
}

interface MarginPenProps {
  scroller: RefObject<HTMLElement | null>;
  paper: PaperDocument;
  onWrite: (draft: NoteDraft) => void;
}

/** With a mouse, a click anywhere in the empty margin starts a note on the line beside it. */
export function MarginPen({ scroller, paper, onWrite }: MarginPenProps) {
  const [top, setTop] = useState<number | null>(null);

  useEffect(() => {
    const box = scroller.current;
    if (!box || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const page = () => box.querySelector<HTMLElement>('.rd-page');
    /** The pointer's height on the page while it is in the empty margin */
    const heightIn = (e: MouseEvent): number | null => {
      const article = page();
      const margin = article?.querySelector('.rd-margin')?.getBoundingClientRect();
      if (!article || !margin?.width || e.clientX < margin.left || e.clientX > margin.right) return null;
      // The path holds what was pressed, also when the press has taken it off the page already
      if (e.composedPath().some((el) => el instanceof Element && el.matches('.rd-note, .rd-chat'))) return null;
      return e.clientY - article.getBoundingClientRect().top;
    };
    const move = (e: PointerEvent) => setTop(e.buttons ? null : heightIn(e));
    const leave = () => setTop(null);
    const click = (e: MouseEvent) => {
      const article = page();
      if (!article || heightIn(e) === null || window.getSelection()?.isCollapsed === false) return;
      const draft = nearestLine(article, paper, e.clientY);
      if (draft) onWrite(draft);
      setTop(null);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerleave', leave);
    box.addEventListener('scroll', leave, { passive: true });
    box.addEventListener('click', click);
    return () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerleave', leave);
      box.removeEventListener('scroll', leave);
      box.removeEventListener('click', click);
    };
  }, [onWrite, paper, scroller]);

  if (top === null) return null;
  return (
    <span className="rd-pen" style={{ top }} aria-hidden="true">
      <NotebookPen size={15} />
      Write here
    </span>
  );
}
