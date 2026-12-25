import katex, { type KatexOptions } from 'katex';
import type { Mark } from './notes.ts';
import { splitMath, type DisplayToken } from './wordMap.ts';

const escapeHtml = (raw: string) =>
  raw.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const cache = new Map<string, string | null>();

/** KaTeX's HTML, or null when it can't read the TeX. */
export function katexHtml(tex: string, displayMode: boolean, options?: KatexOptions): string | null {
  const key = `${options?.output}${displayMode}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode, throwOnError: true, strict: false, ...options });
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

const OPENING = /[([“‘"']+$/;
const CLOSING = /^[)\]”’"'.,;:!?]+/;
const BASE = '<span class="base">';
const MATH_END = '</span></span></span>';
const glued = (mark: string) => `<span class="rd-glued">${escapeHtml(mark)}</span>`;

/**
 * Browsers may break a line on either side of a formula, which leaves a bracket or a full stop alone.
 * So the marks that touch a formula move inside its first and last unbreakable parts.
 */
export function partsHtml(parts: { math: boolean; text: string }[]): string {
  const texts = parts.map((p) => p.text);
  return parts
    .map((part, i) => {
      if (!part.math) return '';
      let html = partHtml(part);
      const start = html.indexOf(BASE);
      if (start < 0 || !html.endsWith(MATH_END)) return html;
      const before = i > 0 && !parts[i - 1].math ? texts[i - 1].match(OPENING)?.[0] : undefined;
      const after = i + 1 < parts.length && !parts[i + 1].math ? texts[i + 1].match(CLOSING)?.[0] : undefined;
      if (after) {
        html = `${html.slice(0, -MATH_END.length)}${glued(after)}${MATH_END}`;
        texts[i + 1] = texts[i + 1].slice(after.length);
      }
      if (before) {
        html = `${html.slice(0, start + BASE.length)}${glued(before)}${html.slice(start + BASE.length)}`;
        texts[i - 1] = texts[i - 1].slice(0, -before.length);
      }
      return html;
    })
    .map((html, i) => (parts[i].math ? html : partHtml({ math: false, text: texts[i] })))
    .join('');
}

export const textHtml = (text: string) => partsHtml(splitMath(text));

/**
 * One span per sentence (`data-s` is its first token), and inside it one per word if `words`.
 * Highlighted words sit in a `mark`, a new one in every sentence. Where two overlap, the later one shows.
 */
export function sentencesHtml(tokens: DisplayToken[], words: boolean, marks: Mark[] = []): string {
  let html = '';
  let open: Mark | undefined;
  tokens.forEach((token, i) => {
    const mark = marks.filter((m) => m.from <= i && i <= m.to).pop();
    if (open && (mark !== open || token.startsSentence)) {
      html += '</mark>';
      open = undefined;
    }
    if (token.startsSentence) html += `${i ? '</span> ' : ''}<span class="rd-sentence" data-s="${i}">`;
    else html += ' ';
    if (mark && !open) html += `<mark class="rd-mark${mark.hasWords ? ' has-words' : ''}" data-note="${escapeHtml(mark.id)}"${mark.lab ? ` data-lab="${mark.lab}"` : ''}>`;
    open = mark;
    const inner = partsHtml(token.parts);
    html += words ? `<span data-w="${i}">${inner}</span>` : inner;
  });
  return html && `${html}${open ? '</mark>' : ''}</span>`;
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
