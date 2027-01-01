import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Sheets } from '../../lib/sheets/openSheets';
import type { SheetView } from './SheetView';

/** Pages are drawn when they are this close to the view, in heights of it */
const NEAR = '100%';
/** A size has to last this long before the page is drawn again for it */
const SETTLED_MS = 250;

interface SheetInkProps {
  page: number;
  sheets: Sheets;
  view: SheetView;
  isDark: boolean;
  style: CSSProperties;
}

/** What is printed on one page. It lies over the highlights, like ink, and lets every tap through. */
export function SheetInk({ page, sheets, view, isDark, style }: SheetInkProps) {
  const holder = useRef<HTMLDivElement | null>(null);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    const el = holder.current!;
    let drawing: AbortController | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let isNear = false;
    let timer = 0;
    const clear = () => {
      if (!canvas) return;
      // Phones give the memory back only from a canvas without a size
      canvas.width = canvas.height = 0;
      canvas.remove();
      canvas = null;
    };
    const draw = async () => {
      const width = Math.round(view.inkWidth());
      if (!isNear || !width || (canvas && canvas.width > width * 0.85 && canvas.width < width * 1.7)) return;
      drawing?.abort();
      const own = (drawing = new AbortController());
      try {
        const next = await sheets.draw(page, { width, isDark, signal: own.signal });
        if (own.signal.aborted) return void (next.width = next.height = 0);
        clear();
        canvas = next;
        el.append(next);
        setProblem(false);
      } catch (err) {
        if (own.signal.aborted) return;
        console.warn(`Page ${page} could not be drawn`, err);
        setProblem(true);
      }
    };
    const near = new IntersectionObserver(
      ([entry]) => {
        isNear = entry.isIntersecting;
        if (isNear) return view.draw(el, draw);
        drawing?.abort();
        clear();
      },
      { root: el.closest('.rd-scroll'), rootMargin: `${NEAR} 0%` }
    );
    near.observe(el);
    const unsubscribe = view.subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => view.draw(el, draw), SETTLED_MS);
    });
    return () => {
      drawing?.abort();
      near.disconnect();
      unsubscribe();
      window.clearTimeout(timer);
      clear();
    };
  }, [isDark, page, sheets, view]);

  return (
    <div ref={holder} className={`pl-ink${isDark ? ' is-dark' : ''}`} data-page={page} style={style}>
      {problem && <span>This page could not be drawn.</span>}
    </div>
  );
}
