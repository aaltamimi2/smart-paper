import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FilmScene } from '../../../types/film';
import type { Shown } from '../../../lib/film/state';
import { moveTo, type Rect, type StageLayout } from './layout';
import { equationHtml } from './tex';

interface EquationProps {
  scene: Extract<FilmScene, { kind: 'equation' }>;
  shown: Shown;
  layout: StageLayout;
  isDocked: boolean;
}

interface Measures {
  w: number;
  h: number;
  /** Where the parts are in the formula */
  parts: Record<number, Rect>;
}

/** An equation whose parts light up one after the other. Later it stands small beside what builds on it. */
export function Equation({ scene, shown, layout, isDocked }: EquationProps) {
  const { main, dock, em, shape } = layout;
  const html = useMemo(() => equationHtml(scene.parts), [scene.parts]);
  const formula = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<Measures | null>(null);

  useLayoutEffect(() => {
    const el = formula.current;
    if (!el) return;
    const measure = () => {
      const from = el.getBoundingClientRect();
      if (!from.width || !el.offsetWidth) return;
      // The stage may be scaling it just now, so everything is taken as a share of the whole
      const by = el.offsetWidth / from.width;
      const parts: Measures['parts'] = {};
      scene.parts.forEach((_, i) => {
        const boxes = [...(el.querySelector(`.fs-p${i}`)?.querySelectorAll('*') ?? [])].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0 && r.width < from.width * 1.01);
        if (!boxes.length) return;
        const [left, top] = [Math.min(...boxes.map((r) => r.left)), Math.min(...boxes.map((r) => r.top))];
        parts[i] = { x: (left - from.left) * by, y: (top - from.top) * by, w: (Math.max(...boxes.map((r) => r.right)) - left) * by, h: (Math.max(...boxes.map((r) => r.bottom)) - top) * by };
      });
      setSize({ w: el.offsetWidth, h: el.offsetHeight, parts });
    };
    measure();
    // Its size changes once more when the fonts for mathematics have arrived
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [html, scene.parts, em]);

  // KaTeX draws the parts, so the lit one is marked in what it drew
  useLayoutEffect(() => {
    const el = formula.current;
    el?.querySelectorAll('.fs-p').forEach((part) => part.classList.toggle('is-lit', shown.part !== null && part.classList.contains(`fs-p${shown.part}`)));
  }, [html, shown.part]);

  const headingHeight = (shape === 'low' ? 2.6 : 5) * em;
  const meaningHeight = (shape === 'low' ? 3.4 : 6.5) * em;
  const room: Rect = { x: main.x, y: main.y + headingHeight, w: main.w, h: main.h - headingHeight - meaningHeight };
  const padding = 1.1 * em;
  const inDock: Rect = { x: dock.x + padding, y: dock.y + padding * 0.6, w: dock.w - padding * 2, h: Math.max(1, dock.h - padding * 1.2) };
  const w = size?.w ?? 1;
  const h = size?.h ?? 1;
  const home: Rect = { x: main.x, y: main.y, w, h };
  const scale = Math.min(shape === 'low' ? 1.1 : shape === 'upright' ? 1.4 : 1.9, (room.w * 0.94) / w, room.h / h);
  const at = `translate(${room.x - main.x + (room.w - w * scale) / 2}px, ${room.y - main.y + (room.h - h * scale) / 2}px) scale(${scale})`;
  const lit = shown.part === null ? undefined : scene.parts[shown.part];
  const box = shown.part === null || isDocked ? undefined : size?.parts[shown.part];
  const last = useRef(box);
  if (box) last.current = box;
  const marker = last.current;
  return (
    <>
      <div className={`fs-place fs-card fs-dock-card${isDocked ? '' : ' is-away'}`} style={{ left: dock.x, top: dock.y, width: dock.w, height: dock.h }} />
      <section className={`fs-place fs-equation${isDocked ? ' is-docked' : ''}`} style={{ left: main.x, top: main.y, width: main.w, height: main.h }}>
        <h2 className="fs-heading">{scene.heading}</h2>
        <div ref={formula} className={`fs-formula${lit && !isDocked ? ' has-lit' : ''}`} style={{ transform: isDocked ? moveTo(home, inDock, home, true) : at, opacity: size ? 1 : 0 }}>
          {/* One pixel, stretched to the part that is lit */}
          <i className={`fs-marker${box ? ' is-on' : ''}`} style={marker && { transform: `translate(${marker.x - 0.35 * em}px, ${marker.y - 0.3 * em}px) scale(${(marker.w + 0.7 * em) / 100}, ${(marker.h + 0.6 * em) / 100})` }} />
          {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <code>{scene.parts.map((p) => p.latex).join(' ')}</code>}
        </div>
        <div className="fs-meaning" style={{ top: Math.min(main.h - meaningHeight, room.y - main.y + (room.h + h * scale) / 2 + (shape === 'low' ? 0.6 : 2) * em) }}>
          {lit?.meaning && !isDocked && <p key={shown.part}>{lit.meaning}</p>}
        </div>
      </section>
    </>
  );
}
