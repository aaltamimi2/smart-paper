import type { Mark } from '../reader/notes.ts';
import type { DisplayToken } from '../reader/wordMap.ts';
import { escapeHtml } from '../prose.ts';
import type { PlacedText } from './place.ts';

/*
 * The words of a passage as boxes that lie under the picture of the page: nobody sees their letters, but they carry
 * the highlights, and can be tapped and selected. Lengths are in thousandths of the page's width (--u).
 */

/** Sets off the signs that linkHtml.ts puts at the ends of a link */
const LINK = /[\uFDD0\uFDD1]/;

const fixed = (n: number) => String(Math.round(n * 100) / 100);

/** Letters are this much smaller than their box */
const LETTER = 0.76;
/** And a space is this share of it. How long words are is only estimated, but where the next one begins is known. */
const SPACE = 0.16;

/** How long text is in the box's font, in its size */
export type Measure = (text: string) => number;

/** Above page n there can be notes, which push it down */
export const roomAbove = (page: number) => `var(--r${page}, 0px)`;

/** The place of a box on the page, for its style */
export function boxStyle(tops: number[], page: number, x: number, y: number, w: number, h: number): string {
  return `left:calc(var(--u)*${fixed(x * 1000)});top:calc(var(--u)*${fixed(tops[page] + y * 1000)} + ${roomAbove(page)});width:calc(var(--u)*${fixed(w * 1000)});height:calc(var(--u)*${fixed(h * 1000)})`;
}

/** A box with letters that reach from one side to the other */
export function textBox(tops: number[], measure: Measure, { page, x0, x1, top, height }: { page: number; x0: number; x1: number; top: number; height: number }, text: string, html: string, more = ''): string {
  const size = height * LETTER;
  const length = [...text].length;
  const spacing = length ? ((x1 - x0) / size - measure(text)) / length : 0;
  return `<i class="pl-b" style="${boxStyle(tops, page, x0, top, x1 - x0, height)};font-size:calc(var(--u)*${fixed(size * 1000)});line-height:calc(var(--u)*${fixed(height * 1000)});letter-spacing:${Math.round(spacing * 1000) / 1000}em"${more}>${html}</i>`;
}

const plain = (text: string) => text.replace(/[\uFDD0\uFDD1]/g, '');
const shownText = (token: DisplayToken) => token.parts.map((p) => p.text).join('');

interface Chunk {
  line: number;
  x0: number;
  x1: number;
  text: string;
  html: string;
  tex?: string;
  /** Others of its line and sentence can join it */
  isOpen: boolean;
}

/**
 * The same as `sentencesHtml` for the page of a PDF: one span per sentence, in it one per word if `words`, and the
 * highlights around them. Each word is followed by one space and has none inside, so that words can be counted.
 */
export function placedHtml(tokens: DisplayToken[], { lines, words: places }: PlacedText, tops: number[], measure: Measure, words: boolean, marks: Mark[] = []): string {
  let html = '';
  let open: Mark | undefined;
  let chunks: Chunk[] = [];
  const write = () => {
    for (const c of chunks) {
      const { page, top, height } = lines[c.line];
      html += textBox(tops, measure, { page, top, height, x0: c.x0, x1: c.x1 }, c.text, c.html, c.tex === undefined ? '' : ` data-tex="${escapeHtml(c.tex)}"`);
    }
    chunks = [];
  };
  /** Where the box of a word ends: at the next one, so that the highlight has no gap, or short of it where a sentence ends */
  const reach = (i: number, line: number, x1: number) => {
    const next = places[i + 1]?.[0];
    const { height } = lines[line];
    if (next?.line !== line || next.x0 <= x1 || next.x0 - x1 > height * 2) return x1;
    return tokens[i + 1].startsSentence ? Math.max(x1, next.x0 - height * SPACE) : next.x0;
  };
  tokens.forEach((token, i) => {
    const mark = marks.filter((m) => m.from <= i && i <= m.to).pop();
    if (token.startsSentence || mark !== open) {
      write();
      if (open) html += '</mark>';
      open = undefined;
    }
    if (token.startsSentence) html += `${i ? '</span>' : ''}<span class="rd-sentence" data-s="${i}">`;
    if (mark && !open) html += `<mark class="rd-mark${mark.hasWords ? ' has-words' : ''}" data-note="${escapeHtml(mark.id)}"${mark.lab ? ` data-lab="${mark.lab}"` : ''}>`;
    open = mark;
    if (words) {
      write();
      html += `<span data-w="${i}">`;
    }
    const space = i + 1 < tokens.length ? ' ' : '';
    const pieces = places[i];
    const isMath = token.parts.some((p) => p.math);
    const marked = shownText(token);
    const whole = isMath || LINK.test(marked);
    if (!pieces.length) {
      write();
      html += `<i class="pl-none">${escapeHtml(marked.replace(/\s+/g, ''))}${space}</i>`;
    } else if (whole) {
      // All letters in the first piece. Cut in two, a link would end in another box than it began in.
      pieces.forEach((p, k) => {
        const text = k ? '' : marked.replace(/\s+/g, '');
        const isLast = k === pieces.length - 1;
        const tex = isMath && !k ? { tex: token.parts.map((o) => (o.math ? `$${plain(o.text)}$` : plain(o.text))).join('') } : {};
        chunks.push({ line: p.line, x0: p.x0, x1: isLast ? reach(i, p.line, p.x1) : p.x1, text: plain(text) + (isLast ? space : ''), html: escapeHtml(text) + (isLast ? space : ''), isOpen: false, ...tex });
      });
    } else {
      let from = 0;
      pieces.forEach((p, k) => {
        const isLast = k === pieces.length - 1;
        const text = marked.slice(from, isLast ? undefined : p.end) + (isLast ? space : '');
        from = p.end;
        const x1 = isLast ? reach(i, p.line, p.x1) : p.x1;
        const last = chunks.at(-1);
        if (last?.isOpen && last.line === p.line && p.x0 >= last.x0) {
          last.text += text;
          last.html += escapeHtml(text);
          last.x1 = Math.max(last.x1, x1);
        } else chunks.push({ line: p.line, x0: p.x0, x1, text, html: escapeHtml(text), isOpen: true });
      });
    }
    if (words) {
      write();
      html += '</span>';
    }
  });
  write();
  return html && `${html}${open ? '</mark>' : ''}</span>`;
}
