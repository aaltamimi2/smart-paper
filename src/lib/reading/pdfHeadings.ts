import { countWords } from './blocks.ts';
import { type Column, looksLikeHeading } from './pdfColumns.ts';
import { STATEMENT } from './pdfRunIn.ts';
import { type Line, mostOf, NAMED_HEADING, REFERENCES } from './pdfLines.ts';

export function markHeadings(pages: Line[][], bodySize: number, pageColumns: Column[][]): void {
  let toc = false;
  let inReferences = false;
  markContents(pages);
  const dotted = pages.flat().filter((l) => l.role === 'body' && l.styled && /^\d{1,2}\.\d{1,2}\.?\s+\p{Lu}/u.test(l.text)).length > 1;
  // Unnumbered headings look like the ones already recognised
  const styles = new Set(pages.flatMap((lines, p) => lines.filter((l) => l.role === 'body' && looksLikeHeading(l, pageColumns[p], bodySize)).map(headingStyle)));
  // So do bold lines that stand alone again and again, as journals set their subsection titles
  const repeated = new Map<string, number>();
  pages.forEach((lines, p) => lines.forEach((l) => {
    if (l.role === 'body' && l.bold && l.size >= bodySize * 0.9 && isStyledHeading(l, lines, pageColumns[p], bodySize, null)) repeated.set(headingStyle(l), (repeated.get(headingStyle(l)) || 0) + 1);
  }));
  repeated.forEach((n, style) => n > 2 && styles.add(style));
  // Others set them in a sans serif or in italics of their own, never used for a whole line of text
  const faces = new Map<string, number>();
  pages.forEach((lines, p) => lines.forEach((l, i) => {
    if (l.role === 'body' && isApart(l, lines, i, pageColumns[p], bodySize)) faces.set(l.font, (faces.get(l.font) || 0) + 1);
  }));
  // Section titles without any bold, told by their capitals, their italics or their name
  const alone = new Set(pages.flatMap((lines, p) => lines.filter((l, i) => l.role === 'body' && isPlainHeading(l, lines, i, pageColumns[p], bodySize))));
  if (alone.size < 3) alone.clear();
  pages.forEach((lines, p) => {
    lines.forEach((l, i) => {
      if (l.role !== 'body' && l.role !== 'footnote' && !(inReferences && l.role === 'equation')) return;
      if (!inReferences && l.role === 'body' && REFERENCES.test(l.text) && p >= pages.length / 2 && /^(?:\[1\]|\(?1[.)])\s/.test(lines[i + 1]?.text ?? '')) {
        inReferences = true;
        l.role = 'references';
        return;
      }
      if (/(?:\.\s?){5,}\s*\d*$/.test(l.text)) {
        l.role = 'toc';
        return;
      }
      const isHead = l.role === 'body' && !l.opensAbstract && !/^S\d+ (?:Fig|Table|Appendix|File|Text|Data|Movie|Video)/.test(l.text) && (l.runIn || looksLikeHeading(l, pageColumns[p], bodySize) || (dotted && standsAloneNumbered(l, lines, pageColumns[p], bodySize)) || isStyledHeading(l, lines, pageColumns[p], bodySize, styles) || ((faces.get(l.font) || 0) > 3 && isApart(l, lines, i, pageColumns[p], bodySize)) || alone.has(l));
      if (toc && !isHead && /\s\d{1,3}$/.test(l.text) && (l.bold || /^\d/.test(l.text) || /^[A-Z]\s/.test(l.text))) {
        l.role = 'toc';
        return;
      }
      // "HJELM, R. P. (2001)" in small capitals is an entry of the list, not a title
      const entry = inReferences && /\p{L}\s?,\s\p{Lu}\.|\(\d{4}/u.test(l.text);
      if (isHead && !entry) {
        // Contents entries look like headings but end in a page number
        if (toc && /\s\d{1,3}$/.test(l.text)) {
          l.role = 'toc';
          return;
        }
        toc = /^(table of )?contents$/i.test(l.text);
        l.role = toc ? 'toc' : 'heading';
        inReferences = REFERENCES.test(l.text);
        if (inReferences) l.role = 'references';
        return;
      }
      if (inReferences && (l.role === 'body' || l.role === 'equation')) l.role = 'references';
      // Second line of a long heading; in a manuscript with wide lines only a small letter tells it from the next title
      const prev = lines[i - 1];
      if (prev?.runIn) return;
      if (prev?.role === 'heading' && l.bold && prev.bold && Math.abs(l.size - prev.size) < 0.4 && prev.y - l.y < l.size * (/^\p{Ll}/u.test(l.text) ? 2.2 : 1.5) && l.text.length < 90 && isOneFace(l) && (l.words > 0 || l.font === prev.font) && (prev.text.length > 40 || l.font === prev.font) && !/^\d/.test(l.text) && !NAMED_HEADING.test(prev.text)) l.role = 'heading';
      else if (prev?.role === 'heading' && !prev.bold && prev.styled && l.role === 'body' && l.font === prev.font && l.styled && l.size === prev.size && prev.y - l.y > 0 && prev.y - l.y < l.size * 1.5 && Math.abs(prev.x0 - l.x0) < l.size * 3 && l.text.length < 90) l.role = 'heading';
    });
  });
}

/** "2. Methods" in another typeface than the text, where the paper numbers its subsections too. */
function standsAloneNumbered(l: Line, lines: Line[], columns: Column[], bodySize: number): boolean {
  return l.styled === true && l.size >= bodySize * 0.95 && l.text.length < 90 && l.x0 < columns[l.col].x0 + 6 && /^\d{1,2}\.?\s+\p{Lu}/u.test(l.text) && !/[.,;:]$/.test(l.text)
    && !lines.some((o) => o !== l && o.col === l.col && o.role === 'body' && o.y > l.y - l.size * 0.5 && o.y - l.y < l.size * 1.5);
}

/** A short line with space above it and text below it, in capitals, in italics or with a usual name. */
function isPlainHeading(l: Line, lines: Line[], at: number, columns: Column[], bodySize: number): boolean {
  const c = columns[l.col];
  if (l.bold || l.term || Math.abs(l.size - bodySize) > bodySize * 0.15 || l.math > 0.1 || (l.x0 > c.x0 + 4 && !(NAMED_HEADING.test(l.text) && Math.abs(l.x0 + l.x1 - c.x0 - c.x1) < l.size * 2)) || l.x1 > c.x0 + (c.x1 - c.x0) * 0.8 || !/^[\p{Lu}\d]/u.test(l.text) || /[.,;:]$/.test(l.text) || !/\p{L}{3}/u.test(l.text) || /^abstract\b\W*\w/i.test(l.text)) return false;
  const below = lines.slice(at + 1).find((o) => o.col === l.col && o.role !== 'header');
  const above = lines.slice(0, at).reverse().find((o) => o.col === l.col && o.role !== 'header' && o.y > l.y);
  // "Ligand Library Preparation" straight under "METHODS"
  const opensSection = !!above && NAMED_HEADING.test(above.text) && /^\p{Lu}[\p{L}-]+(?: (?:of|and|the|for|in|\p{Lu}[\p{L}-]+)){1,6}$/u.test(l.text);
  // MDPI sets "2.1.1. Optimized Structures" like the text
  const isNumbered = /^\d{1,2}(?:\.\d{1,2}){1,3}\.?\s+\p{Lu}\p{Ll}/u.test(l.text) && countWords(l.text) < 14;
  if (!NAMED_HEADING.test(l.text) && !opensSection && !isNumbered && !(l.styled && /\p{Ll}{4}/u.test(l.text) && countWords(l.text) < 12) && !(/\p{Lu}{4}/u.test(l.text) && !/\p{Ll}|\d/u.test(l.text))) return false;
  if (!below || below.y > l.y || below.words + (below.text.match(/^\[?1[\].]/) ? 3 : 0) < 2 || below.y < l.y - l.size * 3.6) return false;
  return !above || above.y - l.y > Math.max(l.size * 1.7, (l.y - below.y) * 1.3) || above.role !== 'body';
}

const isOneFace = (l: Line) => l.items.every((it) => !/\p{L}{2}/u.test(it.str) || it.font === l.font || it.size < l.size * 0.88);

/** A short line in a typeface of its own, right above running text and with space over it. */
function isApart(l: Line, lines: Line[], at: number, columns: Column[], bodySize: number): boolean {
  const c = columns[l.col];
  if (!l.styled || l.term || l.math > 0.2 || !isOneFace(l) || STATEMENT.test(l.text) || /(?<!\bet al)(?<=\p{Ll}{2})\. /u.test(l.text) || l.size < bodySize * 0.95 || l.x0 > c.x0 + bodySize * 1.6 || l.text.length > 90 || !/^[\p{Lu}\d]/u.test(l.text) || /[.,;:]$/.test(l.text) || !/\p{L}{4}/u.test(l.text)) return false;
  // A whole line in italics is a quotation or a statement
  if (/ital|obli|slant|-it\b|CMTI/i.test(l.font) && !/^(?:[A-Z]|\d{1,2}(?:\.\d{1,2})+)\.?\s/.test(l.text) && l.x1 > c.x0 + (c.x1 - c.x0) * 0.85) return false;
  const same = lines.filter((o) => o !== l && o.col === l.col && o.role !== 'header' && o.role !== 'float');
  const above = same.filter((o) => o.y > l.y).sort((a, b) => a.y - b.y)[0];
  if (above && above.font === l.font && above.y - l.y < l.size * 1.6 && above.role === 'heading') return true;
  // The next line is text, or the second line of the title
  const below = lines.slice(at + 1, at + 4).find((o) => o.col === l.col && o.y < l.y && (!o.styled || o.font !== l.font));
  if (!below || below.styled || below.words < 2 || l.y - below.y > l.size * 4.5) return false;
  return !above || above.y - l.y > l.size * 1.45 || above.role === 'heading' || (above.font === l.font && above.y - l.y < l.size * 1.6 && lines.indexOf(above) === at - 1 && isApart(above, lines, at - 1, columns, bodySize));
}

export const headingStyle = (l: Line) => `${l.size}/${l.bold}`;

function isStyledHeading(l: Line, lines: Line[], columns: Column[], bodySize: number, styles: Set<string> | null): boolean {
  const distinct = l.size > bodySize * 1.12 || (l.bold && l.size >= bodySize * 0.9);
  if (!distinct || (styles && !styles.has(headingStyle(l)) && !(l.bold && l.size > bodySize * 1.15)) || l.text.length > 90 || l.math > 0.3 || !/^[\p{Lu}\d]/u.test(l.text) || /[.,;:]$/.test(l.text) || !/\p{L}{3}/u.test(l.text)) return false;
  if (l.x0 > columns[l.col].x0 + (styles && l.bold ? bodySize * 1.3 : 4)) return false;
  // Stands alone: nothing beside it, and space above
  return !lines.some((o) => o !== l && o.col === l.col && o.role !== 'header' && ((Math.abs(o.y - l.y) < l.size * 0.6) || (o.y > l.y && o.y - l.y < l.size * 1.35)));
}

/** Contents set as plain lines: "2.1 Ideal mixing 209", with page numbers that only go up. */
export function markContentsRuns(pages: Line[][]): void {
  let last = 0;
  let going = false;
  pages.slice(0, 6).forEach((lines) => {
    const entries = lines.filter((l) => l.role === 'body' && /^\d{1,2}(?:\.\d{1,2})*\.?\s+\p{L}.*\s\d{1,4}$/u.test(l.text)).sort((a, b) => b.y - a.y);
    const rising: Line[] = [];
    let at = going ? last : 0;
    for (const l of entries) {
      const n = Number(l.text.match(/\d+$/)?.[0]);
      if (n < at) continue;
      rising.push(l);
      at = n;
    }
    going = rising.length >= (going ? 2 : 5) && rising.length > entries.length * 0.8;
    if (!going) return;
    last = at;
    rising.forEach((l) => (l.role = 'toc'));
  });
}

const CONTENTS = /^(?:table of contents|contents|list of (?:figures|tables))$/i;
/** Contents pages: entries with a page number at the right edge. */
function markContents(pages: Line[][]): void {
  let previous = false;
  /** How the entries of the page before were set */
  let face = '';
  const faceOf = (l: Line) => `${l.font}/${l.size}`;
  for (const lines of pages) {
    const titled = lines.some((l) => CONTENTS.test(l.text));
    // The pages of a journal's volume are numbered in thousands
    const pageNumber: RegExp = titled || previous ? /^\d{1,5}$/ : /^\d{1,3}$/;
    const numbers = lines.filter((l) => l.role !== 'header' && pageNumber.test(l.text) && !lines.some((o) => o.col === l.col && o.x0 > l.x1 && Math.abs(o.y - l.y) < 3));
    const entries = numbers.map((n) => lines.filter((l) => l !== n && Math.abs(l.y - n.y) < 3 && l.x1 <= n.x0)).filter((e) => e.length);
    const leaders = lines.filter((l) => /(?:\.\s?){5,}/.test(l.text));
    const goesOn: boolean = previous && entries.length > 0 && entries.flat().every((l) => l.styled && faceOf(l) === face);
    const active: boolean = titled ? entries.length + leaders.length >= 2 : goesOn || (previous && entries.length + leaders.length >= 5);
    previous = active;
    if (!active) continue;
    face = mostOf(entries.flat(), faceOf, () => 1) ?? '';
    // Between them, entries whose number stands too close to be apart, and the second lines of long ones
    for (const col of [0, 1, 2]) {
      const ys = entries.flat().filter((l) => l.col === col).map((l) => l.y);
      lines.filter((l) => l.role === 'body' && l.styled && l.col === col && faceOf(l) === face && l.y > Math.min(...ys) - l.size * 1.6 && l.y < Math.max(...ys)).forEach((l) => (l.role = 'toc'));
    }
    numbers.forEach((n) => (n.role = 'toc'));
    entries.flat().forEach((l) => (l.role = 'toc'));
    leaders.forEach((l) => (l.role = 'toc'));
    lines.filter((l) => CONTENTS.test(l.text) || (l.role !== 'toc' && l.words === 0 && /^\d+$/.test(l.text) && l.role !== 'header')).forEach((l) => (l.role = 'toc'));
  }
}
