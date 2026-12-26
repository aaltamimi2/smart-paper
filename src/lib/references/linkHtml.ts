import type { DisplayToken } from '../reader/wordMap.ts';
import type { Span } from './cited.ts';

/*
 * Makes the sources and figures that a text names into places to tap. The text turns into HTML word by word, so signs
 * that no text has (Unicode sets them aside for such use) hold the ends of a link on the way there.
 */

const OPEN = '\uFDD0';
const CLOSE = '\uFDD1';

/** One word of a link, or all of it. The keyboard stops at the first. */
interface Piece {
  span: Span;
  isFirst: boolean;
}

/** Puts the ends of links into a stretch of text that begins at `start` */
function markStretch(text: string, start: number, spans: Span[], pieces: Piece[]): string {
  let marked = '';
  let done = 0;
  for (const span of spans) {
    const [from, to] = [Math.max(0, span.from - start), Math.min(text.length, span.to - start)];
    if (from >= to) continue;
    marked += `${text.slice(done, from)}${OPEN}${text.slice(from, to)}${CLOSE}`;
    done = to;
    pieces.push({ span, isFirst: span.from >= start });
  }
  return marked + text.slice(done);
}

/** The words of a text with the ends of its links in them. `finish` puts the links into the HTML made from them. */
export function linkTokens(text: string, tokens: DisplayToken[], spans: Span[]): { tokens: DisplayToken[]; finish: (html: string) => string } {
  if (!spans.length) return { tokens, finish: (html) => html };
  const pieces: Piece[] = [];
  let at = 0;
  const linked = tokens.map((token) => {
    while (/\s/.test(text[at])) at++;
    const parts = token.parts.map((part) => {
      const start = at;
      at += part.text.length + (part.math ? 2 : 0);
      return part.math ? part : { ...part, text: markStretch(part.text, start, spans, pieces) };
    });
    return { ...token, parts };
  });
  return { tokens: linked, finish: (html) => putLinks(html, pieces) };
}

/** The same for a text that is shown as a whole */
export function linkText(text: string, spans: Span[], toHtml: (text: string) => string): string {
  if (!spans.length) return toHtml(text);
  const pieces: Piece[] = [];
  return putLinks(toHtml(markStretch(text, 0, spans, pieces)), pieces);
}

function putLinks(html: string, pieces: Piece[]): string {
  let next = 0;
  return html
    .replaceAll(OPEN, () => {
      const { span, isFirst } = pieces[next++];
      const to = 'refs' in span ? `data-refs="${span.refs.join(' ')}" data-group="${span.group.join(' ')}"` : `data-float="${span.float}"`;
      return `<span class="rd-cite" role="button"${isFirst ? ' tabindex="0"' : ''} ${to}>`;
    })
    .replaceAll(CLOSE, '</span>');
}
