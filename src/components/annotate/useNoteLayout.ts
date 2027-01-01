import { useLayoutEffect, type RefObject } from 'react';
import type { PageNote } from '../../lib/annotate/useAnnotations';
import { linesOf } from '../../lib/reader/lines';
import { stackNotes } from '../../lib/reader/notes';

const GAP = 14;

interface MarginCards {
  /** The first line of what a question's card is about. Its words carry no mark on the page. */
  lineOf: (page: HTMLElement, id: string) => DOMRect | undefined;
  /** Without one the cards stand elsewhere on the page, and are new ones once there is */
  hasMargin: boolean;
  /** The note that was asked for, which gets its own line */
  shown?: string;
}

/** The block that a note without words of its own belongs to. On a PDF's page the notes are kept apart from the blocks. */
function blockOf(page: HTMLElement, card: HTMLElement): Element | null {
  const key = card.closest<HTMLElement>('[data-at]')?.dataset.at;
  if (key === undefined) return card.parentElement!.previousElementSibling;
  return page.querySelector(key ? `[data-block="${CSS.escape(key)}"]` : '.pl-sheet');
}

/**
 * Puts every note of the margin beside its line. Where there is no margin the notes stand in the text, and
 * the page lays them out itself.
 */
export function useNoteLayout(scroller: RefObject<HTMLElement | null>, notes: PageNote[], { lineOf, hasMargin, shown }: MarginCards): void {
  useLayoutEffect(() => {
    const page = scroller.current?.querySelector<HTMLElement>('.rd-page');
    if (!page) return;
    const cards = [...page.querySelectorAll<HTMLElement>('.rd-note')];
    if (!cards.length) return;

    const lay = () => {
      if (getComputedStyle(cards[0]).position !== 'absolute') return;
      const top = page.getBoundingClientRect().top;
      const placed = cards.map((card, order) => {
        const id = CSS.escape(card.dataset.noteId!);
        const isAsked = card.classList.contains('rd-asked');
        const line = isAsked ? null : (page.querySelector(`[data-note="${id}"]`) ?? blockOf(page, card));
        // Of a highlight over several lines, the first one
        const box = isAsked ? lineOf(page, card.dataset.noteId!) : line && (linesOf(line)[0] ?? line.getBoundingClientRect());
        return { card, order, anchor: (box?.top ?? top) - top, height: card.offsetHeight };
      });
      placed.sort((a, b) => a.anchor - b.anchor || a.order - b.order);
      const written = placed.findIndex(({ card }) => card.matches('.is-writing, .is-listening'));
      const pivot = written < 0 && shown ? placed.findIndex(({ card }) => card.dataset.noteId === shown) : written;
      const tops = stackNotes(placed, pivot, GAP);
      placed.forEach(({ card }, i) => {
        card.style.top = `${Math.round(tops[i])}px`;
        card.classList.add('is-placed');
      });
    };
    lay();
    const resized = new ResizeObserver(lay);
    resized.observe(page);
    cards.forEach((card) => resized.observe(card));
    return () => resized.disconnect();
  }, [hasMargin, lineOf, notes, scroller, shown]);
}
