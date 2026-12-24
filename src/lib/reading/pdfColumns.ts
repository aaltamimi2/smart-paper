import { type Line, median, NAMED_HEADING, NUMBERED_HEADING, type PdfPageText } from './pdfLines.ts';

/* ---------------------------------------------------------------- columns */

export interface Column {
  x0: number;
  x1: number;
}

/** Decides one or two columns from whole lines of prose, not from loose fragments. */
export function findColumns(lines: Line[], page: PdfPageText, bodySize: number, prior: number | null): number {
  const mid = page.width / 2;
  let crossing = 0;
  let left = 0;
  let right = 0;
  for (const l of lines) {
    if (Math.abs(l.size - bodySize) > bodySize * 0.25 || l.words < 3) continue;
    const n = l.text.length;
    if (l.x0 < mid - 12 && l.x1 > mid + 12) crossing += n;
    else if (l.x1 <= mid + 12) left += n;
    else right += n;
  }
  const split = left + right;
  // The two columns of a first page can be short, below a long abstract
  const facing = lines.filter((l) => l.words >= 3 && l.x1 <= mid + 12 && lines.some((o) => o.words >= 3 && o.x0 >= mid - 12 && Math.abs(o.y - l.y) < l.size * 0.85)).length;
  if (facing >= (prior === 2 ? 4 : 16)) return 2;
  if (crossing + split < 300 && prior) return prior;
  return split > crossing && left > 150 && right > 150 ? 2 : prior === 2 && split > crossing ? 2 : 1;
}

export function assignColumns(lines: Line[], page: PdfPageText, count: number, bodySize: number): Column[] {
  const prose = lines.filter((l) => l.words >= 3 && Math.abs(l.size - bodySize) < bodySize * 0.25);
  const edge = (v: number[], q: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] : 0);
  const mid = page.width / 2;
  const span = (ls: Line[], fallback: Column): Column => {
    if (ls.length < 3) return fallback;
    return { x0: edge(ls.map((l) => l.x0), 0.25), x1: edge(ls.map((l) => l.x1), 0.8) };
  };
  if (count === 1) {
    lines.forEach((l) => (l.col = 0));
    // Where the captions are wider than the text, the text tells the column
    const text = prose.filter((l) => Math.abs(l.size - bodySize) < 0.3);
    const whole = span(text.length > 4 ? text : prose, { x0: page.width * 0.12, x1: page.width * 0.88 });
    return [whole, whole, whole];
  }
  for (const l of lines) {
    const crosses = l.x0 < mid - 14 && l.x1 > mid + 14;
    l.col = crosses ? 0 : (l.x0 + l.x1) / 2 < mid ? 1 : 2;
  }
  // The short last line of a paragraph as wide as the page belongs to it, not to the left column
  for (const l of [...lines].sort((a, b) => b.y - a.y)) {
    const above = l.col === 1 && lines.find((o) => o.col === 0 && o.words >= 4 && o.font === l.font && Math.abs(o.size - l.size) < 0.3 && o.y > l.y && o.y - l.y < l.size * 1.6 && Math.abs(o.x0 - l.x0) < 2);
    if (above && !lines.some((o) => o.col === 2 && Math.abs(o.y - l.y) < l.size * 0.9)) l.col = 0;
  }
  const left = span(prose.filter((l) => l.col === 1), { x0: page.width * 0.08, x1: mid - 10 });
  const right = span(prose.filter((l) => l.col === 2), { x0: mid + 10, x1: page.width * 0.92 });
  return [{ x0: left.x0, x1: right.x1 }, left, right];
}

export function lineLeading(lines: Line[], bodySize: number): number {
  const gaps: number[] = [];
  const prose = lines.filter((l) => l.words >= 4 && Math.abs(l.size - bodySize) < 0.6);
  for (let i = 1; i < prose.length; i++) {
    const g = prose[i - 1].y - prose[i].y;
    if (prose[i].col === prose[i - 1].col && g > bodySize * 0.9 && g < bodySize * 2.6) gaps.push(g);
  }
  return median(gaps) || bodySize * 1.2;
}

/** A line of running text: many words, and reaching across most of its column. */
export function isProseLine(l: Line, columns: Column[], bodySize: number): boolean {
  const c = columns[l.col];
  const width = c.x1 - c.x0;
  return l.words >= 4 && l.math < 0.5 && l.size > bodySize * 0.92 && l.size < bodySize * 1.08 && l.x1 - l.x0 > width * 0.62 && l.x0 < c.x0 + width * 0.12;
}

export function looksLikeHeading(l: Line, columns: Column[], bodySize: number): boolean {
  if (l.text === 'ABSTRACT') return true;
  // Manuscripts centre their section titles
  if (l.bold && NAMED_HEADING.test(l.text) && Math.abs(l.x0 + l.x1 - columns[l.col].x0 - columns[l.col].x1) < bodySize * 3) return true;
  if (l.text.length > 110 || l.math > 0.5) return false;
  const c = columns[l.col];
  if (l.x0 > c.x0 + (c.x1 - c.x0) * 0.45) return false;
  // "I. Introduction" and "2.1. Sample", centred over their column
  const isCentred = Math.abs(l.x0 + l.x1 - c.x0 - c.x1) < bodySize * 2 && l.x0 > c.x0 + bodySize * 2;
  if (isCentred && l.size >= bodySize * 0.95 && l.x1 - l.x0 < (c.x1 - c.x0) * 0.8 && /^(?:\d{1,2}|[IVX]{1,5})\.\s+\p{Lu}[^.]{4,}$/u.test(l.text) && !/[.;:]$|\p{Ll}.*,$|\d{4}/u.test(l.text)) return true;
  if (isCentred && l.styled && l.size >= bodySize * 0.95 && /^(?:\d{1,2}(?:\.\d{1,2})+|[A-Z])\.\s+\p{Lu}\p{Ll}/u.test(l.text) && !/\d{4}|,\s\p{Lu}\./u.test(l.text) && !/[.,;:]$/.test(l.text)) return true;
  if (NAMED_HEADING.test(l.text) && (l.bold || l.size >= bodySize * 1.05)) return true;
  // "2.1. Molecular dynamics" in italics or a sans serif
  if (l.styled && l.size >= bodySize * 0.95 && l.x0 < c.x0 + bodySize * 2.5 && /^\d{1,2}(?:\.\d{1,2}){1,3}\.?\s+\p{Lu}/u.test(l.text) && !/[.,;:]$/.test(l.text)) return true;
  return (l.bold || l.size > bodySize * 1.12) && NUMBERED_HEADING.test(l.text) && /\p{L}{3}/u.test(l.text) && !/[.,;]$/.test(l.text.replace(/\.$/, ''));
}
