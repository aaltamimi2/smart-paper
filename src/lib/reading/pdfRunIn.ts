import { BOLD_FONT, isSentenceEnd, type Line, makeLine, NAMED_HEADING } from './pdfLines.ts';

/**
 * Section titles that share a line with their paragraph: "Sample preparation. We dissolved …".
 * They are told by their typeface, and by a journal using it for this again and again.
 */

/** Bold openings that name a statement, a step or a note rather than a section */
export const STATEMENT = /^(?:abstract|S\d+|theorem|lemma|proof|proposition|corollary|definition|remarks?|examples?|assumptions?|claim|notes?|step|case|algorithm|property|question|key ?words?|observation|condition|hypothesis|conjecture|fact|notation|problem|exercise|figure|fig|table|eqs?|equation|scheme|movie|video|supplementary|r?q\d|h\d|e-?mail|citation|copyright|doi|input|output|require|ensure|\(?[a-z]\))(?![\p{L}])/iu;
/** The roles of authors, which some journals set in bold before the names */
const CREDIT = /^(?:conceptualization|data curation|formal analysis|funding acquisition|investigation|project administration|resources|software|supervision|validation|visualization|writing\b.*)\W*$/i;
const NUMBER = /^(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?|[IVX]{1,5}\.|[A-Z]\.)\s+\p{Lu}/u;

/** Some journals keep "fi" and other signs in fonts of their own: "AdvOTb65e.B+fb" beside "AdvOTb65e.B" */
const faceOf = (it: { font: string }) => it.font.replace(/\+[\da-f]{2}$/, '');

interface RunIn {
  line: Line;
  /** Where in the line the paragraph starts */
  cut: number;
  /** Whole lines above that the title starts on */
  above: Line[];
  style: string;
  title: string;
}

/** Splits such lines in two; the title gets `runIn`, and the text goes on as a line of its own. */
export function splitRunIns(pages: Line[][], bodyFont: string | undefined, bodySize: number): void {
  const found = pages.flatMap((lines) => lines.flatMap((l, i) => {
    const r = l.role === 'body' && !l.opensAbstract ? runInOf(l, lines.slice(Math.max(0, i - 3), i), bodyFont, bodySize) : null;
    return r ? [r] : [];
  }));
  const count = new Map<string, number>();
  for (const r of found) count.set(r.style, (count.get(r.style) ?? 0) + 1);
  for (const r of found) {
    if ((count.get(r.style) ?? 0) < (BOLD_FONT.test(r.style.split('/')[0]) ? 2 : 3) && !/^(?:\d{1,2}(?:\.\d{1,2})+|[IVX]+\.|[A-Z]\.)/.test(r.title) && !NAMED_HEADING.test(r.title)) continue;
    const lines = pages.find((p) => p.includes(r.line)) as Line[];
    const { sheet, page, col, styled } = r.line;
    const [head, ...rest] = [r.line.items.slice(0, r.cut), r.line.items.slice(r.cut)].filter((items) => items.length).map((items) => Object.assign(makeLine(items, sheet), { page, col }));
    const [text] = rest;
    const stop = text?.items[0];
    if (stop && /^[.:]\s/.test(stop.str)) {
      const str = stop.str.replace(/^[.:]\s+/, '');
      const gone = stop.width * (1 - str.length / stop.str.length);
      Object.assign(text, makeLine([{ ...stop, str, x: stop.x + gone, width: stop.width - gone }, ...text.items.slice(1)], sheet), { page, col });
      head.items.push(stop);
    }
    // The title is one line, also when it was set on two
    const title = r.above.length ? Object.assign(r.above[0], { runIn: true, text: r.title, y: r.line.y, items: [...r.above.flatMap((a) => a.items), ...head.items] }) : Object.assign(head, { runIn: true, styled: true, text: r.title });
    const at = lines.indexOf(r.above[0] ?? r.line);
    lines.splice(at, r.above.length + 1, title, ...rest.map((l) => Object.assign(l, { styled, y: r.line.y })));
  }
}

function runInOf(l: Line, before: Line[], bodyFont: string | undefined, bodySize: number): RunIn | null {
  if (Math.abs(l.size - bodySize) > bodySize * 0.12) return null;
  const { items } = l;
  const letters = (s: string) => /\p{L}{2}/u.test(s);
  const first = items.find((it) => letters(it.str));
  if (!first || faceOf(first) === bodyFont) return null;
  let cut = items.findIndex((it, i) => i > 0 && letters(it.str) && faceOf(it) !== faceOf(first) && it.size > l.size * 0.88);
  // The title can fill its line to the end
  if (cut < 0 && BOLD_FONT.test(faceOf(first)) && /\.$/.test(l.text)) cut = items.length;
  if (cut < 0 || (items[cut] && faceOf(items[cut]) !== bodyFont)) return null;
  // Brackets and numbers of the text can come before its first word
  while (cut > 1 && cut < items.length && items[cut - 1].font === bodyFont && (items[cut - 1].str.trim() ? !/^[.:]\s*$/.test(items[cut - 1].str) : /[^\s.:]/.test(items[cut - 2].str) && items[cut - 2].font === bodyFont)) cut--;
  // "1. MODEL-B^54: A finer model" is an entry of a list
  if (items[cut]?.str.trim() && items[cut].size < l.size * 0.88) return null;
  const own = makeLine(items.slice(0, cut), l.sheet).text;
  const above: Line[] = [];
  // The title can have started on the lines above
  for (const o of [...before].reverse()) {
    const next = above[0] ?? l;
    // The first line of a paragraph stands in; the ones after it don't
    if (next.x0 > o.x0 + 3) break;
    const isWhole = o.role === 'body' && o.col === l.col && o.items.every((it) => !letters(it.str) || faceOf(it) === faceOf(first)) && o.y - next.y > 0 && o.y - next.y < l.size * (/^\p{Ll}/u.test(next.text) ? 2.2 : 1.6);
    if (!isWhole || /[.:]$/.test(o.text) || NAMED_HEADING.test(o.text) || NUMBER.test(next.text) || (!/\p{Ll}/u.test(o.text) && /\p{Ll}/u.test(own))) break;
    above.unshift(o);
  }
  const title = [...above.map((o) => o.text), own].reduce((a, b) => (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`));
  // LaTeX leaves a wide space after a title without a full stop
  const isSpaced = BOLD_FONT.test(faceOf(first)) && cut < items.length && items[cut].x - Math.max(...items.slice(0, cut).filter((it) => it.str.trim()).map((it) => it.x + it.width)) > l.size * 0.55;
  // Nature sets the full stop in the type of the text
  const isStopped = items[cut] !== undefined && /^[.:]\s/.test(items[cut].str);
  const isClosed = isSpaced || isStopped || /[.:?—–]$/.test(title) || (NUMBER.test(title) && !/\p{Ll}/u.test(title.replace(NUMBER, '')));
  if (!isClosed || title.length < 4 || title.length > 160 || !/^(?:[\p{Lu}\d(]|\p{L}{1,3}[\p{Lu}\d-])/u.test(title) || !/\p{L}{3}/u.test(title) || STATEMENT.test(title) || CREDIT.test(title) || /,$|\bet al\b|\(\d{4}/.test(title)) return null;
  // "Hyun Park: Writing – review" lists what each author did
  if (!/contribution/i.test(own) && CREDIT.test(items.slice(cut).map((it) => it.str).join('').split(/[,:;.]/)[0])) return null;
  // A name set in italics in the middle of a paragraph is no title: the line above must have ended
  const top = above[0] ?? l;
  const last = before.filter((o) => !above.includes(o)).reverse().find((o) => o.col === l.col && o.y > top.y);
  if (last?.role === 'body' && !last.styled && last.y - top.y < l.size * 2 && !isSentenceEnd(last.text)) return null;
  return { line: l, cut, above, style: `${faceOf(first)}/${l.size}`, title: title.replace(/(?<![.\s]\p{Lu})[.:—–]\s*$/u, '').trim() };
}
