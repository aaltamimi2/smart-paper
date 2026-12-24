import katex from 'katex';
import 'katex/dist/katex.min.css';
import { escapeHtml, proseToHtml } from './prose';

/** A formula drawn by KaTeX, on a line of its own if `displayMode`. */
export function texHtml(tex: string, displayMode = false): string {
  try {
    return katex.renderToString(tex.trim(), { displayMode, throwOnError: false, strict: false });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

export const proseHtml = (text: string) => proseToHtml(text, (tex) => texHtml(tex));
