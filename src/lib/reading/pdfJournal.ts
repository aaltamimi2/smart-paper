import { type Line, NAMED_HEADING, type PdfPageText } from './pdfLines.ts';

/**
 * What a journal prints around a paper: a cover, its own name above the title, and a narrow column
 * with dates and licences beside the abstract. None of it is part of the paper.
 */

/** Names and labels that journals and archives print larger than, or right above, the title */
const BANNER = /^(?:HHS Public Access|Author manuscript|Draft version\b.*|Typeset using\b.*|View (?:Article|Journal)(?: Online)?(?:\s*\|.*)?|(?:PLOS|PLoS)\b[\p{L} ]{0,40}|(?:COMPUTATIONAL )?BIOLOGY|GENETICS|PATHOGENS|NEGLECTED TROPICAL DISEASES|PCCP|(?:RSC|ACS|AIP|IOP|BMC|NAR) [\p{Lu}][\p{L}& ]{2,40}|Chemical Science|Nucleic Acids Research|(?:EDGE|RESEARCH|REVIEW|ORIGINAL|FEATURE|PERSPECTIVE)(?: RESEARCH)? ARTICLE|PAPER|COMMUNICATION|REVIEW|OPEN ACCESS|Open Access|Article|ARTICLE|Letter|LETTER)$/u;

/** The page that opens the paper itself; the pages before it are a cover or a publisher's notice. */
export function openingPage(pages: PdfPageText[], pageLines: Line[][]): number {
  const [page] = pages;
  const lines = pageLines[0]?.filter((l) => l.role === 'body') ?? [];
  if (pages.length < 3 || !lines.length) return 0;
  const isNotice = /^Since January 2020 Elsevier has created a COVID-19 resource cent/.test(lines.slice(0, 3).map((l) => l.text).join(' '));
  const picture = page.graphics.some((g) => g.image && (g.x1 - g.x0) * (g.y1 - g.y0) > page.width * page.height * 0.3);
  const isCover = picture && lines.reduce((n, l) => n + l.words, 0) < 60 && !lines.some((l) => NAMED_HEADING.test(l.text));
  if (!isNotice && !isCover) return 0;
  pageLines[0].forEach((l) => (l.role = 'front'));
  return 1;
}

export function markJournalFurniture(page: PdfPageText, lines: Line[], bodySize: number): void {
  const live = () => lines.filter((l) => l.role === 'body');
  for (const l of live()) if (l.y > page.height * 0.7 && BANNER.test(l.text)) l.role = 'header';
  markName(page, live(), bodySize);
  markSideColumn(page, live(), bodySize);
}

/** The largest words at the top are the journal's when a longer title stands below them. */
function markName(page: PdfPageText, lines: Line[], bodySize: number): void {
  const upper = lines.filter((l) => l.y > page.height * 0.45);
  const largest = Math.max(0, ...upper.map((l) => l.size));
  const name = upper.filter((l) => l.size > largest * 0.93);
  if (!name.length || name.some((l) => l.y < page.height * 0.8) || name.reduce((n, l) => n + l.text.split(/\s+/).length, 0) > 4) return;
  const foot = Math.min(...name.map((l) => l.y));
  const title = upper.filter((l) => l.y < foot && l.size > bodySize * 1.35 && l.size < largest * 0.93);
  if ((title.map((l) => l.text).join(' ').match(/\p{L}{3,}/gu) ?? []).length >= 4) name.forEach((l) => (l.role = 'header'));
}

/** Small print in a narrow column to the left of the title and abstract. */
function markSideColumn(page: PdfPageText, lines: Line[], bodySize: number): void {
  const main = new Map<number, Line[]>();
  for (const l of lines) {
    if (l.x0 < page.width * 0.2 || l.x0 > page.width * 0.45 || l.words < 4 || l.x1 < page.width * 0.7) continue;
    const at = [...main.keys()].find((x) => Math.abs(x - l.x0) < 2.5) ?? l.x0;
    main.set(at, [...(main.get(at) ?? []), l]);
  }
  const [edge, text] = [...main].sort((a, b) => b[1].length - a[1].length)[0] ?? [0, []];
  if (text.length < 5) return;
  const lowest = Math.min(...text.map((l) => l.y));
  const highest = Math.max(...lines.filter((l) => Math.abs(l.x0 - edge) < 2.5).map((l) => l.top));
  for (const l of lines) {
    if (l.x1 < edge - 3 && l.y > lowest - l.size * 2.2 && l.y < highest + l.size * 2 && l.size < bodySize * 1.05 && !NAMED_HEADING.test(l.text)) l.role = 'margin';
  }
}
