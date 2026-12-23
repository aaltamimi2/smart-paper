import katex from 'katex';
import { splitMath, type DisplayToken } from './wordMap.ts';

const escapeHtml = (raw: string) =>
  raw.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const cache = new Map<string, string | null>();

/** KaTeX's HTML, or null when it can't read the TeX. */
function katexHtml(tex: string, displayMode: boolean): string | null {
  const key = `${displayMode}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode, throwOnError: true, strict: false });
    } catch {
      html = null;
    }
    cache.set(key, html);
  }
  return html;
}

/** Citation numbers printed as superscripts reach the text as "word.^12,13". */
const raised = (html: string) => html.replace(/\^(\d+(?:[,−–-]\d+)*|[*†‡]|[a-f](?![\p{L}\d]))/gu, '<sup>$1</sup>');

/** Money is stored with a wide dollar sign, because an ordinary one marks mathematics. */
const money = (html: string) => html.replace(/＄/g, '$');

const partHtml = (part: { math: boolean; text: string }) =>
  part.math ? (katexHtml(part.text, false) ?? `<code>${escapeHtml(part.text)}</code>`) : money(raised(escapeHtml(part.text)));

export const textHtml = (text: string) => splitMath(text).map(partHtml).join('');

/** One span per sentence (`data-s` is its first token), and inside it one per word if `words`. */
export function sentencesHtml(tokens: DisplayToken[], words: boolean): string {
  let html = '';
  tokens.forEach((token, i) => {
    if (token.startsSentence) html += `${i ? '</span> ' : ''}<span class="rd-sentence" data-s="${i}">`;
    else html += ' ';
    const inner = token.parts.map(partHtml).join('');
    html += words ? `<span data-w="${i}">${inner}</span>` : inner;
  });
  return html && `${html}</span>`;
}

/** A displayed equation, with the term being spoken picked out in colour. */
export function equationHtml(tex: string, term?: string): string | null {
  const at = term ? tex.indexOf(term) : -1;
  if (term && at >= 0) {
    const marked = `${tex.slice(0, at)}\\textcolor{#b4480c}{${term}}${tex.slice(at + term.length)}`;
    const html = katexHtml(marked, true);
    if (html) return html;
  }
  return katexHtml(tex, true);
}
