import { memo, useMemo } from 'react';
import type { PaperDocument } from '../../../types/paper';
import { formulaHtml } from './tex';

/** Where the formulas float, in percent of the room under the chapters, with their size */
const PLACES = [
  [26, 10, 1.9],
  [72, 6, 1.6],
  [84, 42, 2.1],
  [1, 50, 2.1],
  [58, 74, 1.7],
  [33, 73, 2],
  [90, 72, 1.5],
];

/** They move this many times a second, all at the same moments */
const STEPS = 5;

/** The paper's own formulas, those that are neither too short to mean anything nor too long to float */
function formulasOf(paper: PaperDocument): string[] {
  const shown = paper.segments.flatMap((s) => (s.latex ? s.latex : [...s.displayText.matchAll(/\$([^$]{8,60})\$/g)].map((m) => m[1])));
  return [...new Set(shown)].filter((tex) => tex.length <= 90 && /\S\s*(=|\\sum|\\int|\\frac|\\propto|\\approx)\s*\S/.test(tex) && !/=\s*$/.test(tex)).slice(0, 12);
}

/** The dark behind everything, with the paper's mathematics drifting in it, hardly visible. `top` is where the chapters end. */
export const Backdrop = memo(function Backdrop({ paper, top }: { paper: PaperDocument; top: number }) {
  const formulas = useMemo(() => {
    const drawn = formulasOf(paper).map(formulaHtml).filter(Boolean);
    // A paper with few of them shows each twice, far apart
    return PLACES.flatMap((_, i) => drawn[i] ?? (drawn.length > 2 ? (drawn[i - drawn.length] ?? []) : []));
  }, [paper]);
  return (
    <div className="fs-backdrop" aria-hidden="true">
      <div className="fs-glow" />
      <div className="fs-floats" style={{ top: `calc(var(--film-head, 0px) + ${top}px)` }}>
        {formulas.map((html, i) => {
          const seconds = 46 + i * 9;
          return (
            <div key={i} className="fs-float" style={{ left: `${PLACES[i][0]}%`, top: `${PLACES[i][1]}%`, fontSize: `${PLACES[i][2]}em`, animationDuration: `${seconds}s`, animationTimingFunction: `steps(${seconds * STEPS})`, animationDirection: i % 2 ? 'alternate' : 'alternate-reverse' }} dangerouslySetInnerHTML={{ __html: html }} />
          );
        })}
      </div>
    </div>
  );
});
