import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Highlighter, MessageCircle, Mic, NotebookPen, Trash2 } from 'lucide-react';
import type { NoteSpot, PaperDocument } from '../../types/paper';
import { MAX_QUOTE, quoteBetween, shownText, wordsBetween } from '../../lib/reader/notes';
import { wordEnds } from '../../lib/reader/wordRange';
import type { Annotations, PageNote } from '../../lib/annotate/useAnnotations';
import type { NoteDraft } from '../../lib/useNotebook';

/** How much text lies between the start of a passage and a point in it */
function offsetIn(run: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(run);
  before.setEnd(node, offset);
  return before.toString().length;
}

const elementAt = (node: Node) => (node instanceof Element ? node : node.parentElement);

/** What is selected on the page, as whole words. Null when it is nothing that a note can be about. */
export function readSelection(page: HTMLElement, paper: PaperDocument): NoteDraft | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!page.contains(range.commonAncestorContainer)) return null;
  // Words of an answer are there to be read and copied
  if (elementAt(range.commonAncestorContainer)?.closest('.rd-chat, .rd-asked')) return null;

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

  const start = elementAt(range.startContainer);
  const equation = start?.closest<HTMLElement>('.rd-equation')?.dataset.segment;
  if (equation) {
    const spot: NoteSpot = [Number(equation), 0];
    return { quote: quoteBetween(paper.segments, spot, spot), note: '', place: { from: spot, to: spot } };
  }

  // References and other parts that aren't read aloud
  const quote = selection.toString().replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE);
  const block = start?.closest<HTMLElement>('[data-block]')?.dataset.block;
  return quote ? { quote, note: '', ...(block ? { place: { block } } : {}) } : null;
}

interface SelectionBarProps {
  page: RefObject<HTMLElement | null>;
  paper: PaperDocument;
  annotations: Pick<Annotations, 'highlight' | 'write' | 'speak' | 'remove'>;
  /** A highlight that was tapped. The buttons are then about it. */
  chosen?: PageNote;
  onAsk: (about: NoteDraft) => void;
  onLeave: () => void;
}

/** Above the text it is about, or below where there is no room. Phones put their own menu there. */
function spotFor(frame: DOMRect, text: DOMRect): React.CSSProperties | undefined {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;
  const above = text.top - frame.top - BAR_HEIGHT - 8;
  const half = BAR_WIDTH / 2 + 8;
  const left = Math.min(Math.max(text.left + text.width / 2 - frame.left, half), frame.width - half);
  return { left, top: above > TOP_BUTTONS ? above : text.bottom - frame.top + 8, bottom: 'auto' };
}
const BAR_HEIGHT = 48;
const BAR_WIDTH = 420;
const TOP_BUTTONS = 64;

/** What can be done with selected text, or with a highlight. */
export function SelectionBar({ page, paper, annotations, chosen, onAsk, onLeave }: SelectionBarProps) {
  const [selected, setSelected] = useState<{ draft: NoteDraft; spot?: React.CSSProperties } | null>(null);
  const [chosenSpot, setChosenSpot] = useState<React.CSSProperties>();
  const isPressed = useRef(false);

  useEffect(() => {
    let timer = 0;
    // Dragging changes the selection many times a second. On phones a tap on a button first clears it.
    const look = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const box = page.current;
        if (isPressed.current || !box) return;
        const draft = readSelection(box, paper);
        const lines = draft && [...window.getSelection()!.getRangeAt(0).getClientRects()].filter((r) => r.width > 1);
        setSelected(draft && { draft, spot: lines?.length ? spotFor(box.getBoundingClientRect(), lines[0]) : undefined });
      }, 150);
    };
    const press = () => {
      isPressed.current = true;
    };
    const release = () => {
      isPressed.current = false;
      look();
    };
    const scrolled = () => {
      if (window.getSelection()?.isCollapsed === false) look();
    };
    const box = page.current;
    box?.addEventListener('scroll', scrolled, { passive: true });
    document.addEventListener('selectionchange', look);
    document.addEventListener('pointerdown', press);
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    return () => {
      window.clearTimeout(timer);
      box?.removeEventListener('scroll', scrolled);
      document.removeEventListener('selectionchange', look);
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('pointerup', release);
      document.removeEventListener('pointercancel', release);
    };
  }, [page, paper]);

  const root = useRef<HTMLDivElement | null>(null);
  const chosenId = chosen?.id;
  useLayoutEffect(() => {
    const box = page.current;
    if (!chosenId || !box) return;
    const mark = box.querySelector(`[data-note="${CSS.escape(chosenId)}"]`)?.getClientRects()[0];
    setChosenSpot(mark && spotFor(box.getBoundingClientRect(), mark));
    const leave = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) onLeave();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onLeave();
    document.addEventListener('pointerdown', leave);
    document.addEventListener('keydown', onKey);
    box.addEventListener('scroll', onLeave, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', leave);
      document.removeEventListener('keydown', onKey);
      box.removeEventListener('scroll', onLeave);
    };
  }, [chosenId, onLeave, page]);

  const draft = selected?.draft ?? chosen;
  if (!draft) return null;
  const use = (then: (draft: NoteDraft) => void) => () => {
    window.getSelection()?.removeAllRanges();
    setSelected(null);
    onLeave();
    then(draft);
  };
  return (
    <div
      ref={root}
      className="rd-select"
      role="toolbar"
      aria-label={selected ? 'Selected text' : 'Highlight'}
      style={selected ? selected.spot : chosenSpot}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button type="button" onClick={use(onAsk)}>
        <MessageCircle size={17} />
        Ask
      </button>
      <button type="button" onClick={use(annotations.write)}>
        <NotebookPen size={17} />
        Comment
      </button>
      <button type="button" onClick={use(annotations.speak)}>
        <Mic size={17} />
        Speak a note
      </button>
      {selected ? (
        // Without a place, such as the authors, a highlight would never show
        draft.place && (
          <button type="button" onClick={use(annotations.highlight)}>
            <Highlighter size={17} />
            Highlight
          </button>
        )
      ) : (
        <button type="button" onClick={use(() => chosen && annotations.remove(chosen.id))}>
          <Trash2 size={17} />
          Remove
        </button>
      )}
    </div>
  );
}
