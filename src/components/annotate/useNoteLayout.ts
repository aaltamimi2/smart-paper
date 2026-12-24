import { useLayoutEffect, type RefObject } from 'react';
import type { PageNote } from '../../lib/annotate/useAnnotations';
import { stackNotes } from '../../lib/reader/notes';

const GAP = 14;

/**
 * Puts every note of the margin beside its line. Where there is no margin the notes stand in the text, and
 * the page lays them out itself.
 */
export function useNoteLayout(scroller: RefObject<HTMLElement | null>, notes: PageNote[]): void {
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
        const line = page.querySelector(`[data-note="${id}"]`) ?? card.parentElement!.previousElementSibling;
        // Of a highlight over several lines, the first one
        const box = line?.getClientRects()[0] ?? line?.getBoundingClientRect();
        return { card, order, anchor: (box?.top ?? top) - top, height: card.offsetHeight };
      });
      placed.sort((a, b) => a.anchor - b.anchor || a.order - b.order);
      const pivot = placed.findIndex(({ card }) => card.matches('.is-writing, .is-listening'));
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
  }, [notes, scroller]);
}
