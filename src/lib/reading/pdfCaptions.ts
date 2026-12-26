import { type Column, looksLikeHeading } from './pdfColumns.ts';
import { BOLD_FONT, type Float, isSentenceEnd, type Line, makeLine, type PdfGraphic, type PdfPageText } from './pdfLines.ts';

/** "Figure 2.", "Fig 2", "TABLE II", "Appendix 3—figure 1.", "Figure 2—figure supplement 1." */
const CAPTION = /^(?!Appendix \d+\s?[—–-]\s?(?:figure|table)\s*\d+[a-zA-Z](?:\s|$))(Figure|Fig\.?|FIGURE|FIG\.?|Table|TABLE|Tab\.|Algorithm|Scheme|SCHEME|Chart|CHART|Listing|Video|Extended Data (?:Fig\.?|Table)|(?:Supplementary|Supporting|SI|ESI) (?:Figure|Fig\.?|Table)|Appendix \d+\s?[—–-]\s?(?:figure|table)|Author response (?:image|table))\s*((?:S|EV|[A-Z]\.?)?\d+(?:\.\d+)*[a-zA-Z]?|[IVXL]+)((?:\s?[—–-]\s?figure supplement \d+)?)\s*([:.|)]|[–—](?=\s|\p{Lu}\p{Ll}|$)|\s|$)/u;

/** "Figure 1 shows the contour lines …" and "Fig. 2 A shows …" are sentences, however their first words are printed */
const SAYS = /^(?:[A-Z](?:\s?[,–-]\s?[A-Z]|,? and [A-Z])*,? )?(?:shows?|is|are|was|were|has|have|and|also|illustrates?|depicts?|presents?|displays?|compares?|plots?|summari[sz]es?|lists?|gives?|demonstrates?|reports?|contains?|provides?|indicates?|reveals?|suggests?)\b/;

/** The end of a line that a reference to a figure completes */
const BREAKS_OFF = /(?:^|\s)(?:and|or|in|of|see|from|by|to|with|the|cf\.|see also)$|[,;(]$/;

/** "Figure 3" and nothing else */
export const isLoneLabel = (f: Float) => f.caption.length === 1 && /^\S+\s*\S+$/.test(f.caption[0].text);

/** What journals add under a figure: its own address, the list of files that go with it */
const FURNITURE = /^(?:https?:\/\/doi\.org\/10\.\d{4,}\/\S+\.[gt]\d{3}$|The online version of this article includes)/;

function markFurniture(byTop: Line[], taken: Set<Line>): void {
  let listed: Line | null = null;
  for (const l of byTop) {
    const goesOn: boolean = listed !== null && l.font === listed.font && l.size === listed.size && listed.y - l.y < l.size * 2 && Math.abs(l.x0 - listed.x0) < l.size * 2;
    if (!FURNITURE.test(l.text) && !goesOn) continue;
    if (goesOn || /^The online/.test(l.text)) listed = l;
    l.role = 'margin';
    taken.add(l);
  }
}

/** Text of the same column that a line at `y` would continue */
function lineAbove(l: Line, lines: Line[], reach: number): Line | undefined {
  return lines
    .filter((o) => o !== l && o.role === 'body' && (o.col === l.col || o.col === 0) && o.words >= 3 && Math.abs(o.size - l.size) < 0.6 && Math.abs(o.x0 - l.x0) < l.size * 2 && o.y > l.y + 1 && o.y - l.y < reach)
    .sort((a, b) => a.y - b.y)[0];
}

/** The last line of the column before, for a line at the top of its own */
function lastBefore(l: Line, lines: Line[]): Line | undefined {
  const isText = (o: Line) => o.role === 'body' && o.words >= 3 && o.font === l.font;
  if (lines.some((o) => o.col === l.col && o.y > l.y + 1 && isText(o))) return undefined;
  return lines.filter((o) => o.col === l.col - 1 && isText(o)).sort((a, b) => a.y - b.y)[0];
}

/** Where the row of a line ends, when a formula in it has cut it into pieces */
function rowEnd(l: Line, lines: Line[]): number {
  return lines
    .filter((o) => o.x0 > l.x0 && Math.abs(o.y - l.y) < l.size * 0.5)
    .sort((a, b) => a.x0 - b.x0)
    .reduce((end, o) => (o.x0 - end < l.size * 2 ? Math.max(end, o.x1) : end), l.x1);
}

/** The caption that starts on this line, or null when the line only mentions a figure. */
function openCaption(start: Line, lines: Line[], columns: Column[], bodySize: number, leading: number): { float: Float; isAlgorithm: boolean; isAlone: boolean } | null {
  const m = start.text.match(CAPTION);
  if (!m) return null;
  const [whole, name, number, supplement, sign] = m;
  const isAlgorithm = /^Algorithm/.test(name);
  const isPunctuated = /[:.|–—)]/.test(sign);
  const rest = start.text.slice(whole.length).trim();
  // Some journals set the label apart by its typeface alone, or by capitals
  const follows = start.items.slice(1).find((it) => it.str.trim());
  const isApart = new RegExp(`^${whole.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(start.items[0].str.trim()) && follows !== undefined && follows.font !== start.items[0].font && /^[\p{Lu}(]/u.test(rest);
  const isCapital = /^(?:FIG|TABLE|SCHEME|CHART)/.test(name) && /^[\p{Lu}(]/u.test(rest);
  const isBold = BOLD_FONT.test(start.items[0].font) || isApart;
  // "Figure 2 shows that …" at the start of a sentence is prose, not a caption
  if (!isPunctuated && !isBold && !isCapital && !(isAlgorithm && rest) && rest) return null;
  if (!isPunctuated && SAYS.test(rest)) return null;
  // The end of "(Fig. 5B and / Supplementary Fig. S5B). A fit …" and of "… as illustrated in / Figure 1b. The …"
  if (!isCapital && !start.styled && (sign === ')' || /\d[a-zA-Z]$/.test(number)) && Math.abs(start.size - bodySize) < 0.4) return null;
  if (!isPunctuated && !rest && !isBold && start.words > 1) return null;
  // A line of a paragraph that happens to begin with "Table 1."
  const wide = lineAbove(start, lines, leading * 1.15);
  const c = columns[start.col];
  // "… correspond to the errors shown in / Supplementary Figure S6.", also from one column to the next
  const before = wide ?? (start.col > 1 && !isBold && (/^S/.test(number) || sign === ')') ? lastBefore(start, lines) : undefined);
  if (before && before.font === start.font && Math.abs(before.size - start.size) < 0.3 && BREAKS_OFF.test(before.text)) return null;
  if (wide && wide.font === start.font && wide.x1 > c.x1 - start.size * 6 && !isSentenceEnd(wide.text)) return null;
  if (!isBold && lineAbove(start, lines, Math.min(leading, start.size * 1.35) * 1.12)) return null;

  const isTable = /tab(?:le|\.)/i.test(name);
  const word = /^(?:Algorithm|Listing|Video|Appendix|Author)/.test(name) ? name : /^(?:scheme|chart)/i.test(name) ? name[0] + name.slice(1).toLowerCase() : isTable ? 'Table' : 'Figure';
  // The paper itself can have a figure of the same number
  const series = /^S/.test(number) ? '' : /^(supp|e?si\b)/i.test(name) ? 'S' : /^extended/i.test(name) ? 'E' : '';
  const label = `${word.replace(/\s?[—–-]\s?/, '—')} ${series}${number}${supplement.replace(/^\s?[—–-]\s?/, '—')}`;
  return { float: { kind: isTable ? 'table' : 'figure', label, page: start.page, caption: [start], lines: [], col: start.col }, isAlgorithm, isAlone: !rest };
}

/**
 * Finds the captions of a page, each from its label to its last word. What belongs to a caption is
 * taken out of `lines` where it was broken into pieces, and put back as whole lines.
 */
export function findCaptions(lines: Line[], page: PdfPageText, columns: Column[], bodySize: number, leading: number, earlier: Float[]): Float[] {
  const floats: Float[] = [];
  const taken = new Set<Line>();
  const byTop = [...lines].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const isRunningText = (l: Line) => !l.styled && Math.abs(l.size - bodySize) < 0.4;
  const unfinished = earlier.filter((f) => f.caption.length).at(-1);
  if (unfinished?.page === page.pageNumber - 1) continueOverPage(unfinished);
  markFurniture(byTop, taken);

  for (const start of byTop) {
    if (taken.has(start)) continue;
    const opened = openCaption(start, lines, columns, bodySize, leading);
    if (!opened) continue;
    const { float: f, isAlgorithm } = opened;
    let { isAlone } = opened;
    const beside = isAlone && !isAlgorithm ? byTop.find((l) => l !== start && !taken.has(l) && Math.abs(l.y - start.y) < 2.5 && l.x0 > start.x1 - 1 && l.x0 - start.x1 < start.size * 3.2 && !CAPTION.test(l.text)) : undefined;
    if (beside) {
      // "FIGURE 2" and its text, set apart by a wide space
      f.col = beside.col;
      f.caption.push(beside);
      isAlone = false;
    }
    if (isAlgorithm) f.caption.push(...restOfHead(start));
    else {
      continueCaption(f, isAlone);
      f.caption.push(...nextColumn(f));
    }
    f.caption = withPieces(f, lines);
    f.caption.forEach((l) => {
      l.role = 'caption';
      l.float = f;
      taken.add(l);
    });
    floats.push(f);
  }
  // "Figure 3" can also be printed on the picture itself
  return floats.filter((f) => {
    if (!isLoneLabel(f) || !floats.some((o) => o !== f && o.label === f.label && !isLoneLabel(o))) return true;
    Object.assign(f.caption[0], { role: 'body', float: undefined });
    return false;
  });

  /** A caption at the foot of the page before can go on at the top of this one. */
  function continueOverPage(f: Float): void {
    let last = f.caption[f.caption.length - 1];
    if (f.kind !== 'figure' || !last || last.y > last.sheet.height * 0.2) return;
    const isSame = (l: Line) => l.font === last.font && Math.abs(l.size - last.size) < (isRunningText(l) ? 0.6 : 0.2);
    let top = byTop.findIndex((l) => l.words > 1);
    // "Figure 1. continued" stands above the rest
    const again = byTop[top]?.text.match(/^(?:fig(?:ure|\.)?|scheme|chart)\s*(\w+)[.:]?\s*\(?(?:continued|cont\.)\)?\.?$/i);
    const isNamed = again !== null && again !== undefined && f.label.endsWith(` ${again[1]}`);
    if (isNamed) {
      byTop[top].role = 'margin';
      taken.add(byTop[top++]);
    }
    if (top < 0 || !byTop[top] || !isSame(byTop[top]) || byTop[top].y < page.height * 0.8 || CAPTION.test(byTop[top].text) || FURNITURE.test(byTop[top].text)) return;
    const isShort = last.x1 < Math.max(...f.caption.map((l) => l.x1)) - last.size * 4;
    // Manuscripts set captions like their text: only one that breaks off goes on. Some journals set their methods like captions
    const isLikeText = isRunningText(last);
    if (!isNamed && (isLikeText ? isSentenceEnd(last.text) || isShort : isSentenceEnd(last.text) && isShort)) return;
    const { col } = byTop[top];
    let previous: Line | null = null;
    for (const l of byTop.slice(top)) {
      if (col !== 0 && l.col !== col) continue;
      // A word in italics can change the size of its line a little, in the middle of a sentence
      const isGoingOn = !isSentenceEnd(last.text) && l.font === last.font && Math.abs(l.size - last.size) < 0.6;
      if (previous && (previous.y - l.y > last.size * (isLikeText ? 1.75 : 1.6) || !(isSame(l) || isGoingOn) || FURNITURE.test(l.text) || CAPTION.test(l.text))) break;
      f.caption.push(l);
      taken.add(l);
      Object.assign(l, { role: 'caption', float: f });
      previous = l;
      last = l;
    }
  }

  /** The name of an algorithm stands between the first two of its three rules, and can take several lines. */
  function restOfHead(start: Line): Line[] {
    const rules = page.graphics.filter((g) => !g.image && g.y1 - g.y0 < 2 && g.x1 - g.x0 > 150 && g.x0 < start.x0 + 3 && g.x1 > start.x1 - 3);
    const isOverhead = rules.some((g) => g.y0 > start.y && g.y0 - start.y < start.size * 2.5);
    const below = [...new Set(rules.filter((g) => g.y0 < start.y).map((g) => Math.round(g.y0)))].sort((a, b) => b - a);
    if (!isOverhead || below.length < 2 || start.y - below[0] > start.size * 6) return [];
    return byTop.filter((l) => l !== start && !taken.has(l) && l.y < start.y && l.y > below[0] && l.x0 > start.x0 - 3 && l.x1 < rules[0].x1 + 3);
  }

  /** Some journals set a long caption in two columns under a wide figure. */
  function nextColumn(f: Float): Line[] {
    const [first] = f.caption;
    const last = f.caption[f.caption.length - 1];
    const next = columns[last.col + 1];
    if (f.kind !== 'figure' || f.caption.length < 2 || last.col === 0 || !next || Math.abs(last.size - bodySize) < 0.4) return [];
    const beside = byTop.filter((l) => !taken.has(l) && !f.caption.includes(l) && l.col === last.col + 1 && l.font === last.font && Math.abs(l.size - last.size) < 0.2 && l.y < first.y + 2 && l.y > last.y - last.size * 1.6);
    const isAtTop = beside.length > 0 && first.y - beside[0].y < last.size * 1.6 && Math.abs(beside[0].x0 - next.x0) < last.size && !CAPTION.test(beside[0].text);
    return isAtTop && (beside.length > 1 || !isSentenceEnd(last.text)) ? beside : [];
  }

  /** A tint can be drawn in stripes, and the thin ones look like rules. */
  function isStripe(g: PdfGraphic): boolean {
    return page.graphics.some((o) => o.y1 - o.y0 >= 3 && Math.abs(o.x0 - g.x0) < 1 && Math.abs(o.x1 - g.x1) < 1 && (Math.abs(o.y0 - g.y1) < 0.2 || Math.abs(o.y1 - g.y0) < 0.2));
  }

  /** The caption runs until a gap, a second change of type or a new caption. */
  function continueCaption(f: Float, isAlone: boolean): void {
    const [start] = f.caption;
    let last = f.caption[f.caption.length - 1];
    let x0 = start.x0;
    let right = last.x1;
    let { size } = last;
    /** The label or a bold title may be set in another size than the text */
    let mayChange = isAlone || last.bold;
    // Manuscripts are often set with wide line spacing, captions included
    let gapLimit = Math.max(size * (isAlone ? 1.9 : 1.62), Math.min(leading * 1.08, size * 2.2), / continued\.?$/.test(start.text) ? size * 2.9 : 0);
    // "Figure 2. Slow drops on glass." in a font of its own, a little apart from the text in the same small print
    const isTitled = (l: Line) => l.font !== start.font && isSentenceEnd(start.text) && !isRunningText(l) && Math.abs(l.size - start.size) < 0.2 && Math.abs(l.x0 - x0) < 2;
    for (const l of byTop) {
      if (f.caption.includes(l) || taken.has(l) || l.y >= last.y - Math.min(size, l.size) * 0.6) continue;
      if (l.x1 <= x0 + 2 || l.x0 >= Math.max(right, x0 + 60) - 2 || (l.col !== f.col && f.col !== 0 && !(last === start && l.col === 0 && (isAlone || ((l.font === start.font || isTitled(l)) && Math.abs(l.x0 - x0) < 2))))) continue;
      // The pieces of a formula are gathered afterwards
      if (l.size < size * 0.85 && l.words < 2 && last !== start && last.y - l.y < size * 0.85) continue;
      // Nor does a small fraction within the next line end the caption: "where k = K/(K + 1)"
      if (l.size < size * 0.85 && l.x0 > x0 + size * 4 && byTop.some((o) => Math.abs(o.y - l.y) < size * 0.6 && Math.abs(o.x0 - x0) < 2 && o.x1 < l.x0 + size && Math.abs(o.size - size) < size * 0.08 && o.y < last.y - size * 0.6)) continue;
      if (l.words === 0 && l.x0 > x0 + size && l.x1 - l.x0 < size * 6 && !/\p{L}{3}/u.test(l.text)) continue;
      const gap = last.y - l.y;
      const isFirst = last === start && isAlone;
      const isFull = rowEnd(last, lines) > right - size * 4;
      if (gap > gapLimit * (isFull && l.font === last.font ? 1.35 : 1) && !(last === start && isTitled(l) && gap < size * 2.1)) break;
      // "… in Supplementary / Figure S4. (C) …" goes on with the sentence
      if (CAPTION.test(l.text) && (isFirst || isSentenceEnd(last.text) || (!isFull && !BREAKS_OFF.test(last.text)))) break;
      const turns = mayChange && (isFirst || !l.bold);
      const largest = Math.max(...l.items.map((it) => it.size));
      if (Math.abs(l.size - size) > size * 0.08 && Math.abs(largest - size) > size * 0.02 && !(turns && l.size > size * 0.7 && l.size < size * 1.45)) break;
      if (page.graphics.some((g) => g.y1 - g.y0 < 3 && g.x1 - g.x0 > 70 && g.y0 < last.y && g.y0 > l.y + l.size * 0.4 && g.x0 < l.x1 && g.x1 > l.x0 && !isStripe(g))) break;
      // "TABLE I." can stand in the middle, over a caption as wide as the page
      const isCentred = isFirst && l.x1 > start.x1 && Math.abs(start.x0 + start.x1 - columns[start.col].x0 - columns[start.col].x1) < size * 6;
      if (last === start && l.x0 < x0 - size * 1.6 && !isCentred) break;
      if (!isFirst && looksLikeHeading(l, columns, bodySize)) break;
      const isOwnType = f.kind === 'figure' && !isRunningText(l) && l.words > 1 && Math.abs(l.x0 - x0) < size * 1.6;
      if (!isFirst && !isFull && !isOwnType && !(turns && last.bold && gap < size * 1.5)) break;
      if (!l.bold) mayChange = false;
      if (isCentred) x0 = Math.min(x0, l.x0);
      f.caption.push(l);
      // A label or a short title can't tell whether its caption spans the columns
      if (last === start) f.col = l.col;
      right = Math.max(right, l.x1);
      if (Math.abs(largest - size) > size * 0.02) size = l.size;
      gapLimit = Math.max(gap * 1.25, size * (isFirst ? 1.45 : 1.25));
      last = l;
    }
  }
}

/** Adds the pieces that a formula or a wide space cut out of the caption's lines. */
function withPieces(f: Float, lines: Line[]): Line[] {
  const own = new Set(f.caption);
  const pieces = new Map<Line, Line[]>(f.caption.map((l) => [l, []]));
  const x0 = Math.min(...f.caption.map((l) => l.x0));
  const x1 = Math.max(...f.caption.map((l) => l.x1));
  const [first] = f.caption;
  const last = f.caption[f.caption.length - 1];
  for (let isGrowing = true; isGrowing; ) {
    isGrowing = false;
    for (const l of lines) {
      if (own.has(l) || l.role !== 'body' || (f.col !== 0 && l.col !== 0 && l.col !== f.col) || l.size > first.size * 1.2 || CAPTION.test(l.text)) continue;
      if (l.x0 < x0 - 2 || l.y > first.y + first.size * 0.5 || l.y < last.y - last.size * 0.9) continue;
      const base = [...pieces.keys()].sort((a, b) => Math.abs(a.y - l.y) - Math.abs(b.y - l.y))[0];
      const row = [base, ...(pieces.get(base) as Line[])];
      const isBeside = row.some((o) => l.x0 < o.x1 + base.size * 2.5 && l.x1 > o.x0 - base.size * 2.5);
      const isOnLine = Math.abs(l.y - base.y) < 1.5;
      const isPiece = l.words <= (l.size < base.size * 0.85 ? 1 : 0) && l.x1 - l.x0 < base.size * 8 && l.x1 < x1 + base.size * 2 && f.caption.length > 1;
      if (!isBeside || !(isPiece || (isOnLine && l.x0 > base.x0))) continue;
      own.add(l);
      row.push(l);
      pieces.set(base, row.slice(1));
      isGrowing = true;
    }
  }
  return f.caption.map((base) => {
    const extra = pieces.get(base) as Line[];
    if (!extra.length) return base;
    extra.forEach((l) => lines.splice(lines.indexOf(l), 1));
    const items = [base, ...extra].sort((a, b) => a.x0 - b.x0).flatMap((l) => l.items);
    const inside = extra.some((l) => l.x0 < base.x1 - 1 && l.x1 > base.x0 + 1);
    const { page, col, y, sheet, styled } = base;
    return Object.assign(base, makeLine(inside ? [...items].sort((a, b) => a.x - b.x) : items, sheet), { page, col, y, styled });
  });
}
