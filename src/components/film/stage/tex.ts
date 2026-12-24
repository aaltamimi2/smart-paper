import katex from 'katex';
import 'katex/dist/katex.min.css';

const cache = new Map<string, string>();

function draw(tex: string, displayMode: boolean): string {
  const key = `${displayMode}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      // The parts of an equation are marked with classes, the only thing that is allowed beyond plain TeX
      html = katex.renderToString(tex, { displayMode, throwOnError: true, strict: false, output: 'html', trust: ({ command }) => command === '\\htmlClass' });
    } catch {
      html = '';
    }
    cache.set(key, html);
  }
  return html;
}

/** Empty when KaTeX can't read it */
export const formulaHtml = (tex: string) => draw(tex.trim(), false);

/** An equation in display style whose meaningful parts have the classes fs-p0, fs-p1 and so on. */
export function equationHtml(parts: { latex: string; meaning: string | null }[]): string {
  const marked = parts.map(({ latex, meaning }, i) => (meaning && draw(latex, true) ? `\\htmlClass{fs-p fs-p${i}}{${latex}}` : latex)).join(' ');
  return draw(marked, true) || draw(parts.map((p) => p.latex).join(' '), true);
}
