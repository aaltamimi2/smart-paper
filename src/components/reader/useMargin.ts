import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether the page has a margin beside the text now, which notes.css decides by the room there is. Tells the
 * layout around it where the margin is, for what floats over the page to stand there instead of on the text.
 */
export function useMargin(scroller: RefObject<HTMLElement | null>): boolean {
  const [hasMargin, setHasMargin] = useState(false);
  useLayoutEffect(() => {
    const box = scroller.current;
    const layout = box?.closest<HTMLElement>('.reader-layout');
    const page = box?.querySelector<HTMLElement>('.rd-page');
    if (!box || !layout || !page) return;
    const look = () => {
      const margin = page.querySelector('.rd-margin')?.getBoundingClientRect();
      const width = margin?.width ?? 0;
      if (margin && width) {
        layout.dataset.margin = '';
        layout.style.setProperty('--rd-margin-left', `${Math.round(margin.left - layout.getBoundingClientRect().left)}px`);
        layout.style.setProperty('--rd-margin-width', `${Math.round(width)}px`);
      } else delete layout.dataset.margin;
      setHasMargin(width > 0);
    };
    look();
    const resized = new ResizeObserver(look);
    resized.observe(box);
    // A new text size changes the page, not the box
    resized.observe(page);
    return () => {
      resized.disconnect();
      delete layout.dataset.margin;
    };
  }, [scroller]);
  return hasMargin;
}
