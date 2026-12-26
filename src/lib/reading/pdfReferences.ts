import { type Line, median, REFERENCES } from './pdfLines.ts';

/**
 * Finds the list of references by its heading or by its entries, which run 1, 2, 3 … and name
 * years. Journals title the list in many ways, and Physical Review doesn't title it at all.
 */

const YEAR = /(?<!\d)(?:1[89]|20)\d\d[a-z]?(?!\d)|doi|arxiv|\bin press\b/i;

type Kind = 'square' | 'round' | 'dot' | 'raised' | 'bare';
interface Entry {
  at: number;
  n: number;
  kind: Kind;
}

/** The number that opens an entry: "[1]", "(1)", "1.", "1" or a raised 1 */
function entryNumber(l: Line): Omit<Entry, 'at'> | null {
  const { text } = l;
  const first = l.items[0];
  const raised = first.str.trim().match(/^\d{1,3}$/);
  if (raised && first.size < l.size * 0.88 && /^\d{1,3}\s?[\p{L}“"]/u.test(text)) return { n: Number(raised[0]), kind: 'raised' };
  const m = text.match(/^(?:\[(\d{1,3})\]\.?|\((\d{1,3})\)|(\d{1,3})\.(?!\d)|(\d{1,3}))(?=\s*[\p{L}“"‘(´]|\s*$)/u);
  if (!m) return null;
  const kind: Kind = m[1] ? 'square' : m[2] ? 'round' : m[3] ? 'dot' : 'bare';
  return { n: Number(m[1] ?? m[2] ?? m[3] ?? m[4]), kind };
}

/** Entries that count up from 1, as far as they go. */
function chain(lines: Line[], entries: Entry[], from: Entry): Entry[] {
  const out = [from];
  for (;;) {
    const last = out[out.length - 1];
    // Entries that were added later can be a little larger or smaller than the others
    const isAlike = (e: Entry) => Math.abs(lines[e.at].size - lines[from.at].size) < (e.kind === 'square' && Math.abs(lines[e.at].x0 - lines[last.at].x0) < 2 ? 1.6 : 0.6);
    const next = entries.find((e) => e.kind === from.kind && e.at > last.at && e.n > last.n && e.n <= last.n + 3 && e.at - last.at < 40 * (e.n - last.n) && isAlike(e));
    if (!next) return out;
    // The next number can also stand a few lines further, where columns are read out of order
    const exact = entries.find((e) => e.kind === from.kind && e.at > last.at && e.n === last.n + 1 && e.at - last.at < 40);
    out.push(exact ?? next);
  }
}

export function markReferences(pages: Line[][], bodySize: number): void {
  const lines = pages.flat().filter((l) => ['body', 'footnote', 'equation'].includes(l.role));
  const entries = lines.flatMap((l, at) => {
    const e = entryNumber(l);
    return e ? [{ at, ...e }] : [];
  });
  let after = 0;
  for (const first of entries.filter((e) => e.n === 1)) {
    if (first.at < after) continue;
    const list = chain(lines, entries, first);
    // The numbered compound "1" in the text above is not the first entry
    if (entries.some((e) => e.n === 1 && e.kind === first.kind && e.at > first.at && e.at < (list[1]?.at ?? 0))) continue;
    const title = [1, 2, 3].map((d) => lines[first.at - d]).find((l) => l && REFERENCES.test(l.text));
    if (list.length < (title ? 2 : 6) || (!title && first.at < lines.length * 0.25)) continue;
    const dated = list.filter((e, i) => YEAR.test(lines.slice(e.at, list[i + 1]?.at ?? e.at + 4).map((l) => l.text).join(' '))).length;
    if (dated < list.length * 0.6) continue;
    const end = lastLine(lines, list);
    for (const l of lines.slice(first.at, end + 1)) l.role = 'references';
    if (title) title.role = 'references';
    after = end + 1;
  }
  if (!after) markUnnumbered(lines, bodySize);
}

/** The last entry goes on while its lines follow each other in the same type. */
function lastLine(lines: Line[], list: Entry[]): number {
  let at = list[list.length - 1].at;
  const gaps = list.slice(1).map((e) => lines[e.at - 1].y - lines[e.at].y).filter((g) => g > 0);
  const step = Math.max(median(gaps), lines[at].size * 1.2);
  const hang = median(list.slice(0, -1).flatMap((e) => (lines[e.at + 1] && !entryNumber(lines[e.at + 1]) ? [lines[e.at + 1].x0 - lines[e.at].x0] : [])));
  const left = lines[at].x0 + hang;
  for (let k = 0; k < 12; k++) {
    const last = lines[at];
    const next = lines[at + 1];
    if (!next || next.col !== last.col || next.page !== last.page || Math.abs(next.size - last.size) > 0.4 || last.y - next.y > step * 1.15 || next.y > last.y + 2) break;
    if (hang > 3 && next.x0 < left - 2 && Math.abs(next.y - last.y) > 2) break;
    at++;
  }
  return at;
}

/** Names and years without numbers: everything in the small print of the entries, from the heading on. */
function markUnnumbered(lines: Line[], bodySize: number): void {
  const titles = lines.map((_, i) => i).filter((i) => REFERENCES.test(lines[i].text) && i > lines.length * 0.3 && lines.slice(i + 1, i + 12).filter((o) => YEAR.test(o.text)).length >= 2);
  if (!titles.length) return;
  const at = titles[titles.length - 1];
  lines[at].role = 'references';
  const next = lines.slice(at + 1, at + 25);
  const size = median(next.map((l) => l.size));
  if (Math.abs(size - bodySize) < 0.4) {
    // In the type of the text itself, the list ends at the next title or where no more years are named
    for (const [k, l] of lines.slice(at + 1).entries()) {
      const isTitle = l.words < 12 && (l.size > size * 1.1 || (l.bold && /^(?:[A-Z]\.?\d*|appendix|supplement\w*)\b/i.test(l.text)));
      if (isTitle || !lines.slice(at + 1 + k, at + 15 + k).some((o) => YEAR.test(o.text))) return;
      l.role = 'references';
    }
    return;
  }
  // Where a page is read column by column, other sections can stand between two parts of the list
  const isEntry = (l: Line) => Math.abs(l.size - size) < 0.3 && l.words + (l.text.match(/\p{Lu}\.|\d{4}/gu)?.length ?? 0) > 0;
  let between: Line[] = [];
  for (const l of lines.slice(at + 1)) {
    if (isEntry(l)) {
      // Names in small capitals can come out as lines of another size
      if (between.length < 4 && between.every((o) => o.size < size * 1.5)) between.forEach((o) => (o.role = 'references'));
      l.role = 'references';
      between = [];
    } else if (between.push(l) > 60) return;
  }
}

/** How an entry without a number begins: "Akk, G.," or "Alsop, R. J., Khondker" */
const NAMES = /^\p{Lu}[\p{L}'’ -]+, (?:\p{Lu}\.[ -]?)+,? /u;

/** The reference list, one string per entry. */
export function readReferences(pages: Line[][], join: (before: string, after: string) => string): string[] {
  const entries: string[] = [];
  const lines = pages.flat().filter((l) => l.role === 'references' && !REFERENCES.test(l.text));
  // "2015." and "12" also begin lines in the middle of an entry
  const kinds = new Map<Kind, number>();
  const numbers = lines.map((l) => entryNumber(l));
  numbers.forEach((e) => e && kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1));
  const [kind, count] = [...kinds].sort((a, b) => b[1] - a[1])[0] ?? ['dot', 0];
  const isLabelled = lines.filter((l) => /^\[[^\]]{1,12}\]/.test(l.text)).length > 2;
  const isNumbered = count > Math.max(2, lines.length * 0.1);
  // Some journals set in the first line of an entry, and most its other lines
  const margins = new Map<string, number>();
  const column = (l: Line) => `${l.page} ${l.col}`;
  for (const l of lines) margins.set(column(l), Math.min(margins.get(column(l)) ?? Infinity, l.x0));
  const isSetIn = (l: Line) => l.x0 > margins.get(column(l))! + 3;
  const opening = lines.filter((l) => NAMES.test(l.text));
  const areSetIn = opening.length > 5 && opening.filter(isSetIn).length > opening.length * 0.7 && lines.filter(isSetIn).length < lines.length * 0.6;
  let n = 0;
  let left = Infinity;
  for (const [i, l] of lines.entries()) {
    const last = entries[entries.length - 1];
    const number = numbers[i];
    const counts = number !== null && number.kind === kind && (number.n === 1 || (number.n > n && number.n < n + 6));
    const starts = isNumbered ? counts : isLabelled ? /^\[[^\]]{1,12}\]/.test(l.text) : areSetIn ? isSetIn(l) : l.x0 < left + 2 && /[.\d]$/.test(last ?? '.');
    if (counts) ({ n } = number);
    if (starts || last === undefined) entries.push(l.text);
    else entries[entries.length - 1] = /[\p{L}\d]-$/u.test(last) ? join(last, l.text) : `${last} ${l.text}`;
    left = l.x0;
  }
  return entries;
}
