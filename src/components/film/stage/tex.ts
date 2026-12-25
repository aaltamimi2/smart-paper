import type { KatexOptions } from 'katex';
import { katexHtml } from '../../../lib/reader/render';
import 'katex/dist/katex.min.css';

/** The parts of an equation are marked with classes, the only thing that is allowed beyond plain TeX */
const MARKED: KatexOptions = { output: 'html', trust: ({ command }) => command === '\\htmlClass' };
const draw = (tex: string, displayMode: boolean) => katexHtml(tex, displayMode, MARKED) ?? '';

/** Empty when KaTeX can't read it */
export const formulaHtml = (tex: string) => draw(tex.trim(), false);

/** An equation in display style whose meaningful parts have the classes fs-p0, fs-p1 and so on. */
export function equationHtml(parts: { latex: string; meaning: string | null }[]): string {
  const marked = parts.map(({ latex, meaning }, i) => (meaning && draw(latex, true) ? `\\htmlClass{fs-p fs-p${i}}{${latex}}` : latex)).join(' ');
  return draw(marked, true) || draw(parts.map((p) => p.latex).join(' '), true);
}
