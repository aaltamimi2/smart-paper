import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The height of one row of the grid. Cards span as many rows as they need. */
const ROW = 4;

/**
 * Stacks the cards of a grid in columns, each under the last card of the shortest column, so that a short card
 * leaves no hole. A card in view stays in its column, also when one above it opens or gets its figure.
 */
export function useColumns(list: RefObject<HTMLUListElement | null>, cards: string) {
  const columns = useRef(0);
  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const place = () => {
      const style = getComputedStyle(ul);
      // One column under another on phones
      const now = style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
      const gap = parseFloat(style.columnGap) || 0;
      const items = Array.from(ul.children) as HTMLElement[];
      const spans = items.map((li) => Math.ceil(((li.firstElementChild as HTMLElement).offsetHeight + gap) / ROW));
      const seen = items.map((li) => now === columns.current && li.getBoundingClientRect().top < window.innerHeight);
      columns.current = now;
      const ends = new Array<number>(now).fill(1);
      items.forEach((li, i) => {
        const isWide = li.classList.contains('is-lead');
        const kept = seen[i] ? Number(li.dataset.column) : NaN;
        const column = isWide ? 0 : kept >= 0 ? kept : ends.indexOf(Math.min(...ends));
        const start = isWide ? Math.max(...ends) : ends[column];
        if (isWide) ends.fill(start + spans[i]);
        else ends[column] = start + spans[i];
        li.dataset.column = String(column);
        li.style.gridArea = `${start} / ${column + 1} / span ${spans[i]} / ${isWide ? -1 : 'auto'}`;
      });
    };
    const observer = new ResizeObserver(place);
    observer.observe(ul);
    for (const li of ul.children) observer.observe(li.firstElementChild!);
    place();
    return () => observer.disconnect();
  }, [list, cards]);
}
