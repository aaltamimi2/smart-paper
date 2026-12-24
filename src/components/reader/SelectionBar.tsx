import { useEffect, useRef, useState, type RefObject } from 'react';
import { Highlighter, NotebookPen } from 'lucide-react';
import type { NoteSpot, PaperDocument } from '../../types/paper';
import { MAX_QUOTE, quoteBetween, shownText, wordsBetween } from '../../lib/reader/notes';
import { sentencesHtml } from '../../lib/reader/render';
import { tokenizeDisplay } from '../../lib/reader/wordMap';
import type { NoteDraft } from '../../lib/useNotebook';

/** Where each word of a passage starts and ends in its text on the page. */
function wordEnds(text: string): { start: number; end: number }[] {
  const box = document.createElement('div');
  box.innerHTML = sentencesHtml(tokenizeDisplay(text), true);
  let at = 0;
  return [...box.querySelectorAll('[data-w]')].map((word) => {
    const start = at;
    const end = start + (word.textContent ?? '').length;
    at = end + 1;
    return { start, end };
  });
}

/** How much text lies between the start of a passage and a point in it */
function offsetIn(run: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(run);
  before.setEnd(node, offset);
  return before.toString().length;
}

/** What is selected on the page, as whole words. Null when it is nothing that a note can be about. */
export function readSelection(page: HTMLElement, paper: PaperDocument): NoteDraft | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!page.contains(range.commonAncestorContainer)) return null;

  const touched = [...page.querySelectorAll<HTMLElement>('.rd-run')].flatMap((run): { first: NoteSpot; last: NoteSpot }[] => {
    if (!range.intersectsNode(run)) return [];
    const index = Number(run.dataset.segment);
    const words = wordEnds(shownText(paper.segments[index]));
    const start = run.contains(range.startContainer) ? offsetIn(run, range.startContainer, range.startOffset) : 0;
    const end = run.contains(range.endContainer) ? offsetIn(run, range.endContainer, range.endOffset) : Infinity;
    const held = wordsBetween(words, start, end);
    return held ? [{ first: [index, held[0]], last: [index, held[1]] }] : [];
  });
  if (touched.length > 0) {
    const from = touched[0].first;
    const to = touched[touched.length - 1].last;
    return { quote: quoteBetween(paper.segments, from, to), note: '', place: { from, to } };
  }

  // References and other parts that aren't read aloud
  const quote = selection.toString().replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE);
  const start = range.startContainer;
  const block = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>('[data-block]')?.dataset.block;
  return quote ? { quote, note: '', ...(block ? { place: { block } } : {}) } : null;
}

interface SelectionBarProps {
  page: RefObject<HTMLElement | null>;
  paper: PaperDocument;
  onHighlight: (draft: NoteDraft) => void;
  onWrite: (draft: NoteDraft) => void;
}

/** Two buttons that come up when text of the paper is selected. */
export function SelectionBar({ page, paper, onHighlight, onWrite }: SelectionBarProps) {
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const isPressed = useRef(false);

  useEffect(() => {
    let timer = 0;
    // Dragging changes the selection many times a second. On phones a tap on a button first clears it.
    const look = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!isPressed.current && page.current) setDraft(readSelection(page.current, paper));
      }, 250);
    };
    const press = () => {
      isPressed.current = true;
    };
    const release = () => {
      isPressed.current = false;
      look();
    };
    document.addEventListener('selectionchange', look);
    document.addEventListener('pointerdown', press);
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', look);
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('pointerup', release);
      document.removeEventListener('pointercancel', release);
    };
  }, [page, paper]);

  if (!draft) return null;
  const use = (then: (draft: NoteDraft) => void) => () => {
    window.getSelection()?.removeAllRanges();
    setDraft(null);
    then(draft);
  };
  return (
    <div className="rd-select" role="toolbar" aria-label="Selected text" onMouseDown={(e) => e.preventDefault()}>
      <button type="button" onClick={use(onHighlight)}>
        <Highlighter size={17} />
        Highlight
      </button>
      <button type="button" onClick={use(onWrite)}>
        <NotebookPen size={17} />
        Note
      </button>
    </div>
  );
}
