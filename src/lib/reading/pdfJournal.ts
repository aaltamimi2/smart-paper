import { type Line, NAMED_HEADING, type PdfGraphic, type PdfPageText } from './pdfLines.ts';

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

/** Takes out what is drawn on page after page at the same spot of the margin, such as the journal's logo. */
export function withoutMastheads(pages: PdfPageText[]): PdfPageText[] {
  const inMargin = (g: PdfGraphic, page: PdfPageText) => g.y1 - g.y0 < page.height * 0.06 && (g.y0 > page.height * 0.92 || g.y1 < page.height * 0.08);
  const spot = (g: PdfGraphic, by: number) => [g.x0, g.y0, g.x1, g.y1].map((v) => Math.round((v + by) / 3)).join();
  // Two grids, so that a spot on the edge of one stays inside the other
  const drawn = new Map<string, Set<number>>();
  const keys = (g: PdfGraphic) => [0, 1.5].map((by) => `${by}:${spot(g, by)}`);
  for (const page of pages) for (const g of page.graphics) if (inMargin(g, page)) for (const key of keys(g)) drawn.set(key, (drawn.get(key) ?? new Set()).add(page.pageNumber));
  const isRepeated = (g: PdfGraphic) => keys(g).some((key) => (drawn.get(key)?.size ?? 0) >= Math.max(3, pages.length * 0.3));
  return pages.map((page) => ({ ...page, graphics: page.graphics.filter((g) => !inMargin(g, page) || !isRepeated(g)) }));
}

const MARK = '[\\s*∗†‡§¶#✉⁎]*(?:[a-z\\d](?=\\s?\\p{Lu}))?\\s*';
const NAMES = "\\p{Lu}[\\p{L}\\s.,’'‑-]{2,60}";
/** How the lines begin that journals print at the foot of the first page: dates, addresses, the editor, the licence */
const NOTICE = new RegExp(
  `^${MARK}(?:(?:Manuscript )?(?:Submitted|Received|Accepted|Revised)\\b(?=.*\\d{4})|Published (?:online|by|under|in final)\\b|Available online|(?:\\p{L}+ )?[Cc]orrespond(?:ence|ing authors?)\\b|To whom correspondence|(?:Monitoring |Handling |Associate |Academic )?Editor(?:s|ial)?\\b\\s*:|(?:Edited|Reviewed|Contributed|Communicated) by\\b|E-?mails?\\b|(?:https?://(?:dx\\.)?)?doi(?:\\.org|:)|DOI:?\\s*10\\.|©|Ó\\s*(?:19|20)\\d\\d|Copyright\\b|\\([Cc]\\) ?(?:19|20)\\d\\d|This (?:is an open.access|article was published|article is (?:an open|licensed|distributed|published|a PNAS)|article contains supporting|work is licensed|open access article)|(?:These|Both|The first two|${NAMES}) (?:authors )?(?:are )?(?:have )?contributed equally|(?:Present|Current|Permanent) address|Lead contact|Author (?:contributions|affiliations)\\s*:|Abbreviations(?: used)?\\s*:|(?:Conflicts? of|Competing|Declaration of (?:competing )?) ?interests?\\b|The authors? (?:have )?declares?d?\\b|The ORCID|(?:These|\\p{Lu}\\.) (?:are )?(?:joint|co-?)(?:first|senior|last) authors)`,
  'u',
);

const ADDRESS = /(?:\b|^[a-z\d])(?:Universit\p{L}+|Department|Institut\p{L}*|Laborator\p{L}+|School of|College|Faculty|Hospital|Academy)\b/u;
/** "Molecular Biology of the Cell 37:ar16, 1–8" or "J. Biol. Chem. (2026) 302(2) 111119" at the very foot */
const CITED = /\b\d{1,4}:\s?[a-z]{0,3}\d+, \d|\((?:19|20)\d\d\) \d+ ?\(\d+\) \d/;

/**
 * The small print at the foot of a page, from the first line that begins like a notice down to the last.
 * It stands under a column in the middle of a sentence that goes on in the next one.
 */
function markNotices(page: PdfPageText, lines: Line[], bodySize: number): void {
  // What the running footers took already still holds the small print above and below it together
  const live = lines.filter((l) => l.role === 'body' || l.role === 'header').sort((a, b) => a.y - b.y);
  const seen = new Set<Line>();
  for (const lowest of live) {
    if (lowest.y > page.height * 0.4) break;
    if (seen.has(lowest) || lowest.role === 'header') continue;
    if (lowest.y < page.height * 0.07 && CITED.test(lowest.text)) {
      lowest.role = 'header';
      continue;
    }
    const foot: Line[] = [];
    let x0 = lowest.x0;
    let x1 = lowest.x1;
    for (const l of live) {
      if (l.x0 > x1 + 4 || l.x1 < x0 - 4 || l.y < lowest.y) continue;
      const below = foot[foot.length - 1];
      if (l.y > page.height * 0.5 || l.size > bodySize * 0.95 || (below && l.y - below.y > Math.max(l.size, below.size) * 3)) break;
      foot.push(l);
      if (l.role === 'header') continue;
      seen.add(l);
      x0 = Math.min(x0, l.x0);
      x1 = Math.max(x1, l.x1);
    }
    let end = foot.map((l) => NOTICE.test(l.text)).lastIndexOf(true) + 1;
    if (!end) continue;
    // The addresses of the authors stand above their e-mail
    for (let next = end; next < foot.length && next - end < 8; next++) {
      if (/^(?:Fig|Table|Scheme)/i.test(foot[next].text)) break;
      if (ADDRESS.test(foot[next].text)) end = next + 1;
    }
    for (const l of foot.slice(0, end)) if (l.role === 'body') [l.role, l.isNotice] = ['margin', true];
  }
}

/** The narrow column of a first page can go on beside the text of the second */
export function markSecondPage(page: PdfPageText, lines: Line[], bodySize: number, hasSideColumn: boolean): void {
  if (hasSideColumn) markSideColumn(page, lines.filter((l) => l.role === 'body' && (l.size < bodySize * 0.9 || l.x0 > page.width * 0.2)), bodySize);
  markNotices(page, lines, bodySize);
}

/** Tells whether the page has a narrow column beside its text */
export function markJournalFurniture(page: PdfPageText, lines: Line[], bodySize: number): boolean {
  const live = () => lines.filter((l) => l.role === 'body');
  for (const l of live()) if (l.y > page.height * 0.7 && BANNER.test(l.text)) l.role = 'header';
  markDates(page, live());
  markName(page, live(), bodySize);
  const hasSideColumn = markSideColumn(page, live(), bodySize);
  markNotices(page, lines, bodySize);
  return hasSideColumn;
}

/** The dates and the editor between the title, the names and the abstract */
function markDates(page: PdfPageText, lines: Line[]): void {
  const isDate = (l?: Line) => l?.role === 'margin' && /^Received/.test(l.text);
  const isLink = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\/\S+$/;
  let isLicence = false;
  lines.forEach((l, i) => {
    const above = lines[i - 1];
    const goesOn = above && above.font === l.font && above.size === l.size && above.y - l.y < l.size * 1.6;
    if (/^© ?(?:19|20)\d\d Author\(s\)\. All article content/.test(l.text) || (isLicence && goesOn)) {
      l.role = 'margin';
      isLicence = true;
      return;
    }
    isLicence = false;
    if (/^Special Issue:\s/.test(l.text) && l.y < page.height * 0.4) l.role = 'margin';
    if (l.y < page.height * 0.6) return;
    if (/^(?:Received for publication|Reviewed by members of|Edited by \p{Lu})/u.test(l.text) || (isLink.test(l.text) && isDate(above))) l.role = 'margin';
  });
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
function markSideColumn(page: PdfPageText, lines: Line[], bodySize: number): boolean {
  const main = new Map<number, Line[]>();
  for (const l of lines) {
    if (l.x0 < page.width * 0.2 || l.x0 > page.width * 0.45 || l.words < 4 || l.x1 < page.width * 0.7) continue;
    const at = [...main.keys()].find((x) => Math.abs(x - l.x0) < 2.5) ?? l.x0;
    main.set(at, [...(main.get(at) ?? []), l]);
  }
  const [edge, text] = [...main].sort((a, b) => b[1].length - a[1].length)[0] ?? [0, []];
  if (text.length < 5) return false;
  let found = 0;
  // A summary in a box is set in a little from the text
  const lowest = Math.min(...[...main.values()].flat().filter((l) => Math.abs(l.x0 - edge) < 12).map((l) => l.y));
  // The letters of a journal's logo can stand there too
  const highest = Math.max(...lines.filter((l) => Math.abs(l.x0 - edge) < 12 && (l.words > 0 || NAMED_HEADING.test(l.text))).map((l) => l.top));
  for (const l of lines) {
    if (l.x1 < edge - 3 && l.y > lowest - l.size * 2.2 && l.y < highest + l.size * 2 && l.size < bodySize * 1.05 && !NAMED_HEADING.test(l.text)) {
      l.role = 'margin';
      found++;
    }
  }
  return found > 2;
}
