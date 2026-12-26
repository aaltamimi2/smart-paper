import { findCaptions, isLoneLabel } from './pdfCaptions.ts';
import { type Column, isProseLine, looksLikeHeading } from './pdfColumns.ts';
import { EQ_NUMBER, extent, type Float, type Line, median, type PdfGraphic, type PdfPageText, type Rect, startsWithMark, toBox, union } from './pdfLines.ts';

const isAlgorithm = (f: Float) => /^Algorithm|^Listing/.test(f.label);

/**
 * Finds figures, tables and algorithms by their captions, then claims the text around each one
 * (axis labels, cells) up to the nearest running text. That text is shown as a picture, not read.
 */
export function findFloats(lines: Line[], page: PdfPageText, columns: Column[], bodySize: number, leading: number, earlier: Float[], notices: Line[]): Float[] {
  const floats = findCaptions(lines, page, columns, bodySize, leading, earlier);
  const overlapsX = (a: Line, x0: number, x1: number) => a.x1 > x0 + 2 && a.x0 < x1 - 2;

  // "Method" in bold at the head of a column of a table is no section title
  const isCell = (l: Line) => l.words < 2 && lines.some((o) => o.x0 > l.x1 + l.size && o.col === l.col && Math.abs(o.y - l.y) < 2 && o.words < 3);
  // Biophysical Journal prints its methods as small as its captions
  const isSmallMethods = (l: Line) => l.role === 'body' && !l.styled && l.size > bodySize * 0.7 && l.x1 - l.x0 > (columns[l.col].x1 - columns[l.col].x0) * 0.9 && Math.abs(l.x1 - columns[l.col].x1) < 3;
  // The notes under a table are as small, and begin with a mark
  const isTableNote = (l: Line): boolean => {
    const above = lines.find((o) => o !== l && o.col === l.col && o.font === l.font && Math.abs(o.size - l.size) < 0.2 && o.y > l.y && o.y - l.y < l.size * 1.6);
    const [first] = l.items;
    const isLettered = /^[a-z]$/.test(first.str.trim()) && (first.size < l.size * 0.88 || first.y > l.y + 1);
    return isLettered || startsWithMark(l) || (above !== undefined && isTableNote(above));
  };
  // An abstract in smaller print, above a figure on the first page
  const isSmallText = (l: Line) => l.words >= 5 && ((page.pageNumber === 1 && l.size > bodySize * 0.8 && l.y > page.height * 0.4) || (isSmallMethods(l) && !isTableNote(l)))
    && lines.filter((o) => o.words >= 5 && Math.abs(o.size - l.size) < 0.2 && l.x0 - o.x0 < l.size * 2.5 && l.x0 - o.x0 > -2 && Math.abs(o.x1 - l.x1) < 3 && Math.abs(o.y - l.y) < l.size * 5).length >= 4;
  // Lines that belong to running text, and so bound a float
  const isBoundary = (l: Line) => l.role !== 'body' || isSmallText(l) || isProseLine(l, columns, bodySize) || (looksLikeHeading(l, columns, bodySize) && !isCell(l));
  // The last short line of a paragraph sits right under full lines
  const isParagraphTail = (l: Line) => l.role === 'body' && l.words >= 1 && l.math < 0.6 && ((Math.abs(l.size - bodySize) < 0.6 && Math.abs(l.x0 - columns[l.col].x0) < 3
    && lines.some((o) => o.role === 'body' && isProseLine(o, columns, bodySize) && o.col === l.col && o.y > l.y && o.y - l.y < leading * 1.3))
    // An abstract is often indented, and in its own size
    || lines.some((o) => o.role === 'body' && isSmallText(o) && o.font === l.font && Math.abs(o.size - l.size) < 0.2 && Math.abs(o.x0 - l.x0) < 1.5 && o.y > l.y && o.y - l.y < l.size * 1.4));
  // Title, authors and addresses above a picture on the first page
  const isFrontMatter = (l: Line, art: Rect) => page.pageNumber === 1 && l.y > art.y1 && (l.words > 3 || l.size > bodySize * 1.25 || /\p{L}{3}.*,\s/u.test(l.text));
  const neighbours = (f: Float, up: boolean): Line[] => {
    const cap = f.caption;
    const x0 = Math.min(...cap.map((l) => l.x0));
    const x1 = Math.max(...cap.map((l) => l.x1));
    const c = columns[f.col];
    const wide = { x0: Math.min(x0, f.col ? c.x0 : x0), x1: Math.max(x1, f.col ? c.x1 : x1) };
    const beside = lines.some((l) => l.role === 'body' && isProseLine(l, columns, bodySize) && l.y < Math.max(...cap.map((k) => k.top)) && l.y > Math.min(...cap.map((k) => k.bottom)) && !overlapsX(l, x0, x1));
    const zone = beside ? { x0, x1 } : f.col === 0 ? { x0: Math.min(x0, c.x0), x1: Math.max(x1, c.x1) } : wide;
    let edge = up ? Math.max(...cap.map((l) => l.top)) : Math.min(...cap.map((l) => l.bottom));
    const got: Line[] = [];
    const cands = lines
      .filter((l) => !cap.includes(l) && overlapsX(l, zone.x0, zone.x1) && (up ? l.y > edge - 1 : l.y < edge + 1))
      .sort((a, b) => (up ? a.y - b.y : b.y - a.y));
    for (const l of cands) {
      const gap = up ? l.bottom - edge : edge - l.top;
      if (l.role === 'caption' || l.role === 'float') break;
      if (isAlgorithm(f)) {
        if (gap > leading * 1.1 || looksLikeHeading(l, columns, bodySize)) break;
        if (got.length > 0 && isProseLine(l, columns, bodySize) && !/^\d+:/.test(l.text) && l.x0 <= c.x0 + 1 && gap > leading * 0.45) break;
      } else {
        if (isBoundary(l)) break;
        if (isParagraphTail(l)) break;
        if (!up && gap > leading * 4 && got.length > 0) break;
        // The next section's title, further down than the rows of the table are apart
        if (!up && f.kind === 'table' && got.length > 5 && l.bold && gap > leading * 1.5 && !lines.some((o) => o !== l && Math.abs(o.y - l.y) < 3)) break;
        // Displayed equations next to a float are not part of it
        if (EQ_NUMBER.test(l.text) && l.math > 0.2) break;
      }
      got.push(l);
      edge = up ? Math.max(edge, l.top) : Math.min(edge, l.bottom);
    }
    return got;
  };

  // The tint behind a caption is not its figure
  const isTint = (d: Rect) => floats.some((f) => {
    const cap = extent(f.caption);
    return d.x0 < cap.x0 + 2 && d.x1 > cap.x1 - 2 && Math.abs(d.y0 - cap.y0) < cap.y1 - cap.y0 && d.y0 < cap.y1 && d.y1 - d.y0 < cap.y1 - cap.y0 + f.caption[0].size * 5 && !lines.some((l) => !f.caption.includes(l) && l.y > d.y0 && l.y < d.y1 && l.x1 > d.x0 && l.x0 < d.x1);
  });
  const drawings = findDrawings(page, lines, isBoundary).filter((d) => !isTint(d));
  const claimed = assignDrawings(floats, drawings, lines, columns, isBoundary, earlier);

  for (const f of floats) {
    const own = claimed.get(f) || [];
    const c = columns[f.col];
    const cap = extent(f.caption);
    if (own.length) {
      const art = f.kind === 'figure' ? withDrawnLabels(own.reduce(union), page, lines, isBoundary, drawings.filter((d) => !own.includes(d))) : own.reduce(union);
      f.up = (art.y0 + art.y1) / 2 > (cap.y0 + cap.y1) / 2;
      if (f.kind === 'table') coverCells(f, art);
      // Some tables have rules or a tint around their head only, and rows that go on below
      if (f.kind === 'table' && !f.up) {
        const rows = lines.filter((l) => l.role === 'body' && l.y < art.y0 && l.x0 > art.x0 - 8 && l.x1 < art.x1 + 8 && !isBoundary(l)
          && !drawings.some((d) => !own.includes(d) && l.y > d.y0 && l.y < d.y1 && l.x1 > d.x0 && l.x0 < d.x1)).sort((a, b) => b.y - a.y);
        let edge = art.y0;
        let found = 0;
        let isFull = true;
        for (const l of rows) {
          const cells = rows.filter((o) => Math.abs(o.y - l.y) < 2);
          if (edge - l.top > leading * 1.3 || (cells.length < 2 && l.x1 - l.x0 > (art.x1 - art.x0) * 0.3)) break;
          if (cells.length > 1) found++;
          isFull &&= cells.length > 2;
          edge = Math.min(edge, l.bottom);
        }
        if (found > 3 || (found > 0 && isFull)) art.y0 = edge - 2;
      }
      // The axes of plots side by side look like the rules of a table
      const ruled = (f.kind === 'table' || isAlgorithm(f)) && (art.rules ?? 0) > 1;
      // A panel made of letters and thin lines, such as a molecule, beside the drawing that was found
      const zone = { x0: Math.min(c.x0, cap.x0), x1: Math.max(c.x1, cap.x1) };
      const besideArt = lines.filter((l) => l.y > art.y0 && l.y < art.y1 && l.x0 < zone.x1 && l.x1 > zone.x0 && (l.x1 < art.x0 || l.x0 > art.x1));
      const hasPanel = f.kind === 'figure' && !isAlgorithm(f) && !f.beside && besideArt.length > 5 && besideArt.every((l) => l.role === 'body' && !isBoundary(l) && l.words < 4 && !EQ_NUMBER.test(l.text))
        && ![...claimed].some(([o, ds]) => o !== f && ds.some((d) => d.y0 < art.y1 && d.y1 > art.y0));
      if (hasPanel) {
        const parts = drawings.filter((d) => !own.includes(d) && !d.rules && d.y0 < art.y1 && d.y1 > art.y0 && d.x0 > zone.x0 - 5 && d.x1 < zone.x1 + 5);
        claimed.set(f, [...own, ...parts]);
        Object.assign(art, parts.reduce(union, art));
      }
      // An equation has its number at the right edge of the column
      const isNumbered = (l: Line) => {
        const row = lines.filter((o) => o.role === 'body' && Math.abs(o.y - l.y) < 2 && o.col === l.col);
        return row.includes(l) && row.some((o) => o.math > 0.2) && row.some((o) => o.x1 > columns[l.col].x1 - bodySize * 2.5 && o.text.length < 9 && EQ_NUMBER.test(o.text));
      };
      const inside = lines.filter((l) => {
        if (l.role === 'caption' || l.role === 'float') return false;
        if (f.col !== 0 && l.col !== 0 && l.col !== f.col && (l.x0 > art.x1 || l.x1 < art.x0)) return false;
        const cy = (l.top + l.bottom) / 2;
        const cx = (l.x0 + l.x1) / 2;
        // The white margin of a picture can reach over the end of the text above it
        if (f.kind === 'figure' && cy > art.y1 - leading * 1.5 && isParagraphTail(l)) return false;
        if (f.kind === 'figure' && (isFrontMatter(l, art) || ((cy > art.y1 || cy < art.y0) && isNumbered(l)))) return false;
        if (hasPanel && besideArt.includes(l)) return true;
        const slack = ruled || isBoundary(l) ? 0 : 13;
        const side = ruled ? 8 : f.kind === 'figure' && !isBoundary(l) ? 45 : 30;
        return cy > art.y0 - slack && cy < art.y1 + slack && cx > art.x0 - side && cx < art.x1 + side;
      });
      // Panel titles and legends can sit just outside the drawing, on the far side of the caption
      const loose: Line[] = [];
      if (f.kind === 'figure' && !isAlgorithm(f) && !f.beside) {
        let reach = inside.length ? union(art, extent(inside)) : art;
        const near = (l: Line) => Math.max(l.bottom - reach.y1, reach.y0 - l.top) < 24 && l.x0 > art.x0 - 45 && l.x1 < art.x1 + 45;
        for (const l of neighbours(f, f.up)) {
          // "(b) Φ = D for every 0 < p ≤ 1." belongs to the text above
          const row = lines.filter((o) => o.role === 'body' && Math.abs(o.y - l.y) < 2 && o.col === l.col);
          const isSentence = row.some((o) => o.words > 0 && /[.,;:]$/.test(o.text)) && Math.abs(l.size - bodySize) < 0.4 && Math.min(...row.map((o) => o.x0)) - c.x0 < bodySize * 3;
          // Nor does a note under a table
          const isNote = l.words > 7 && drawings.some((d) => d.rules && !own.includes(d) && d.y0 > l.y && d.y0 - l.y < leading * 4 && d.x0 < l.x1 && d.x1 > l.x0);
          if (inside.includes(l) || !near(l) || isSentence || isNumbered(l) || isNote || isFrontMatter(l, art)) continue;
          loose.push(l);
          reach = union(reach, extent([l]));
        }
      }
      f.lines = [...inside, ...loose];
      const text = f.lines.length ? extent(f.lines) : art;
      const beside = drawings.some((d) => !own.includes(d) && d.y0 < art.y1 && d.y1 > art.y0 && (Math.abs(d.x0 - art.x1) < 40 || Math.abs(art.x0 - d.x1) < 40));
      const over = beside ? 0 : 60;
      const side = !ruled ? 5 : beside ? -1.2 : 3;
      // The rules of a table are its edges; a figure's labels may stick out of the drawing
      const names = f.kind === 'figure' && !isAlgorithm(f) ? axisNames(page, art, lines.filter((l) => !f.lines.includes(l)), drawings.filter((d) => !own.includes(d))) : [];
      const all = ruled ? { ...art, x0: Math.max(art.x0 - over, Math.min(art.x0, text.x0)), x1: Math.min(art.x1 + over, Math.max(art.x1, text.x1)) } : names.reduce(union, union(art, text));
      const textAbove = lines.filter((l) => f.kind === 'figure' && l.role === 'body' && !f.lines.includes(l) && l.bottom < all.y1 + 4 && l.bottom > all.y1 - leading * 2 && l.x1 > all.x0 && l.x0 < all.x1);
      // "Figure 4" in the corner of a page that holds nothing else
      const isInCorner = f.kind === 'figure' && isLoneLabel(f) && cap.y0 < all.y1 && cap.y1 > all.y1 - 30;
      const yTop = f.beside || isInCorner ? all.y1 : f.up ? Math.min(all.y1, ...textAbove.map((l) => l.bottom - 5)) : Math.min(all.y1, cap.y0 - (ruled ? 4 : 3));
      const yBottom = f.beside || isInCorner ? all.y0 : f.up ? Math.max(all.y0, cap.y1 + 2.5) : all.y0;
      // Drawings often carry empty margins that reach a little into the next column's text
      const isTaken = (from: number, to: number) => [...lines.filter((l) => !f.lines.includes(l)).map((l) => extent([l])), ...drawings.filter((d) => !own.includes(d))]
        .some((o) => o.x1 > from - side && o.x0 < to + side && o.y1 > yBottom && o.y0 < yTop);
      const spill = (from: number, to: number) => f.col !== 0 && to > from && to - from < 60 && isTaken(from, to);
      const x0 = f.beside && cap.x0 < art.x0 ? Math.max(cap.x1 + 6, all.x0) : spill(all.x0, c.x0) ? c.x0 : all.x0;
      const x1 = f.beside && cap.x0 > art.x0 ? Math.min(cap.x0 - 6, all.x1) : spill(c.x1, all.x1) ? c.x1 : all.x1;
      f.box = toBox(page, x0 - side, yTop + (ruled ? 1.5 : 4), x1 + side, yBottom - (ruled ? 1.5 : f.up ? 1 : 4));
    } else {
      const above = neighbours(f, true);
      const below = neighbours(f, false);
      const xs = { x0: Math.min(c.x0, cap.x0), x1: Math.max(c.x1, cap.x1) };
      if (isAlgorithm(f) || f.kind === 'table') f.up = !isAlgorithm(f) && above.length > below.length;
      else f.up = above.length > 0 || !below.length;
      f.lines = f.up ? above : below;
      // Running text or a lone page number is not the figure; its whole page is shown instead
      const prose = f.lines.filter((l) => l.words >= 5 && l.x0 < c.x0 + 3 && l.math < 0.2).length;
      if ((isAlgorithm(f) && prose * 2 > f.lines.length) || f.lines.every((l) => /^\d+$/.test(l.text))) f.lines = [];
      if (f.lines.length) {
        const e = extent(f.lines);
        f.box = toBox(page, Math.min(xs.x0, e.x0) - 4, f.up ? e.y1 + 4 : cap.y0 - 1, Math.max(xs.x1, e.x1) + 4, f.up ? cap.y1 + 1 : e.y0 - 5);
      }
    }
    f.lines.forEach((l) => {
      l.role = 'float';
      l.float = f;
    });
  }

  /** Takes in the head above a table's first rule, and columns that reach past the ends of its rules. */
  function coverCells(f: Float, art: Rect): void {
    const cap = extent(f.caption);
    const free = lines.filter((l) => l.role === 'body' && (f.col === 0 || l.col === f.col) && !isProseLine(l, columns, bodySize));
    if (!f.up && cap.y0 > art.y1) {
      const head = free.filter((l) => l.y < cap.y0 && l.y > art.y1 - 1 && l.x0 > art.x0 - 8 && l.x1 < art.x1 + 8);
      if (head.length) art.y1 = Math.max(art.y1, ...head.map((l) => l.top + 1));
    }
    const baselines = (ls: Line[]) => new Set(ls.map((l) => Math.round(l.y / 4))).size;
    const within = free.filter((l) => l.y > art.y0 && l.y < art.y1);
    const rows = baselines(within.filter((l) => l.x1 > art.x0 && l.x0 < art.x1));
    for (;;) {
      const right = within.filter((l) => l.x1 > art.x1 + 1 && l.x0 < art.x1 + bodySize * 4);
      const left = within.filter((l) => l.x0 < art.x0 - 1 && l.x1 > art.x0 - bodySize * 4);
      const isColumn = (ls: Line[]) => rows > 2 && baselines(ls) > Math.max(2, rows * 0.5);
      if (isColumn(right)) art.x1 = Math.max(...right.map((l) => l.x1)) + 3;
      else if (isColumn(left)) art.x0 = Math.min(...left.map((l) => l.x0)) - 3;
      else return;
    }
  }

  // Two captions side by side under one frame: both show it
  for (const f of floats.filter((q) => !q.box)) {
    const cap = extent(f.caption);
    const beside = floats.find((o) => o !== f && o.box && o.kind === f.kind && extent(o.caption).y0 < cap.y1 && extent(o.caption).y1 > cap.y0);
    if (beside) Object.assign(f, { box: beside.box, up: beside.up });
  }

  const unnamed = new Map<Float, Rect>();
  // Drawings without a caption still show as pictures, unless they frame running text
  for (const d of drawings) {
    if ([...claimed.values()].some((ds) => ds.includes(d)) || d.y1 - d.y0 < 40 || d.x1 - d.x0 < 60) continue;
    if (d.y0 > page.height * 0.88 || d.y1 < page.height * (page.pageNumber === 1 ? 0.2 : 0.12)) continue; // a journal's logo
    const inside = lines.filter((l) => l.role === 'body' && l.y > d.y0 - 2 && l.y < d.y1 && l.x0 > d.x0 - 12 && l.x1 < d.x1 + 12);
    if (page.pageNumber === 1 && d.y0 > page.height * 0.8) {
      // Or its masthead: "Contents lists available at …", the journal's name and address
      if (inside.some((l) => /\bcontents\b|homepage|https?:|www\./i.test(l.text))) inside.forEach((l) => (l.role = 'header'));
      continue;
    }
    if (!inside.length && notices.some((l) => l.y > d.y0 && l.y < d.y1 && l.x0 > d.x0 - 12 && l.x1 < d.x1 + 12)) continue; // the frame of the small print
    if (isTextBox(inside)) {
      if (!isFrame(d, page)) continue;
      // Who wrote what and who owns it stands in a box on the first page; "Significance" is worth reading
      const isNotice = page.pageNumber < 3 && inside.some((l) => /^(?:Author (?:affiliations|contributions)|Copyright|©|\W?To whom correspondence)/.test(l.text));
      const isNarrow = d.x1 - d.x0 < page.width * 0.6;
      const isAside = (isNarrow && !inside.some((l) => /^abstract\b/i.test(l.text))) || inside.some((l) => /^significance\b/i.test(l.text));
      if (isNotice && isNarrow) inside.forEach((l) => (l.role = 'margin'));
      else if (isAside) inside.forEach((l) => (l.inBox = isNarrow ? 'beside' : 'across'));
      continue;
    }
    if (d.rules === 2 && d.x1 - d.x0 < 130) continue; // the bars of two fractions
    if (d.rules && (!inside.length || inside.some((l) => l.size > bodySize * 1.25))) continue; // rules around the title
    const columnsOfText = new Set(inside.map((l) => Math.round(l.x0 / 12))).size;
    if (inside.some(isBoundary) && !(d.rules && d.rules > 2 && columnsOfText > 1 && inside.filter(isBoundary).length < inside.length * 0.5)) continue;
    // The parts of a graphical abstract, side by side, are one picture
    const half = page.pageNumber === 1 && !d.rules ? [...unnamed].find(([, art]) => isBeside(art, d, page)) : undefined;
    const art = half ? union(half[1], d) : d;
    const box = toBox(page, art.x0 - 5, art.y1 + 4, art.x1 + 5, art.y0 - 4);
    const f: Float = half ? Object.assign(half[0], { box, lines: [...half[0].lines, ...inside] }) : { kind: d.rules ? 'table' : 'figure', label: '', page: page.pageNumber, caption: [], lines: inside, col: 0, box };
    if (!d.rules) unnamed.set(f, art);
    inside.forEach((l) => {
      l.role = 'float';
      l.float = f;
    });
    if (!half) floats.push(f);
  }
  return floats;
}

function isBeside(a: Rect, b: Rect, page: PdfPageText): boolean {
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.7 && Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) < page.width * 0.06;
}

/** Whether something is drawn around, behind, or above and below this part of the page; a strip down the margin is not. */
function isFrame(d: Rect, page: PdfPageText): boolean {
  const wide = page.graphics.filter((g) => Math.min(g.x1, d.x1) - Math.max(g.x0, d.x0) > (d.x1 - d.x0) * 0.8);
  return wide.some((g) => g.y0 < d.y0 + 12) && wide.some((g) => g.y1 > d.y1 - 12);
}

/** Sentences set one below the other, in a frame or on a tint */
function isTextBox(inside: Line[]): boolean {
  const sentences = inside.filter((l) => l.words >= 3 && l.math < 0.3);
  const length = (ls: Line[]) => ls.reduce((n, l) => n + l.text.length, 0);
  const left = median(sentences.map((l) => l.x0));
  return sentences.length >= 4 && length(sentences) > length(inside) * 0.7 && sentences.filter((l) => Math.abs(l.x0 - left) < l.size * 1.5).length > sentences.length * 0.7;
}

/** Groups a page's shapes, images and table rules into whole drawings. */
function findDrawings(page: PdfPageText, lines: Line[], isBoundary: (l: Line) => boolean): Rect[] {
  const flat = (g: Rect) => g.y1 - g.y0 < 3;
  const barrier = (a: Rect, b: Rect, table = false, top = false) => {
    const lo = Math.min(a.y1, b.y1);
    const hi = Math.max(a.y0, b.y0);
    const x0 = Math.max(a.x0, b.x0);
    const x1 = Math.min(a.x1, b.x1);
    return hi > lo && lines.some((l) => l.y > lo - 1 && l.y < hi && l.x1 > x0 + 2 && l.x0 < x1 - 2 && isBoundary(l)
      // Some journals draw the top rule above the table's caption
      && !(top && l.role === 'caption' && l.float?.kind === 'table' && a.y0 - extent(l.float.caption).y1 < l.size * 2 && a.y0 > l.y)
      // Sentences inside a table stand in from the ends of its rules
      && !(table && l.role === 'body' && l.x0 > x0 + 3 && l.x1 < x1 + 1));
  };
  // Tables: horizontal rules that share both ends
  const segments = page.graphics.filter((g) => flat(g) && !g.image).sort((a, b) => b.y0 - a.y0 || a.x0 - b.x0);
  const joined: Rect[] = [];
  for (const g of segments) {
    // Many tables draw each rule cell by cell
    const same = joined.find((q) => Math.abs(q.y0 - g.y0) < 0.7 && g.x0 < q.x1 + 1.5 && g.x1 > q.x0 - 1.5);
    if (same) Object.assign(same, union(same, g));
    else joined.push({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 });
  }
  const hasText = (t: Rect) => lines.some((l) => l.y > t.y0 && l.y < t.y1 && l.x1 > t.x0 && l.x0 < t.x1);
  const rules = joined.filter((g) => g.x1 - g.x0 > 70);
  const tables: (Rect & { n: number; ys: number[] })[] = [];
  for (const r of rules) {
    const t = tables.find((q) => Math.abs(q.x0 - r.x0) < 5 && Math.abs(q.x1 - r.x1) < 5 && !barrier(q, r, true, q.n === 1));
    if (t) {
      Object.assign(t, union(t, r));
      t.n++;
      t.ys.push(r.y0);
    } else tables.push({ ...r, n: 1, ys: [r.y0] });
  }
  // A rule with nothing between it and the rest belongs to the page or to the next float
  for (const t of tables) {
    const empty = (a: number, b: number) => a - b > 8 && !hasText({ ...t, y1: a, y0: b });
    while (t.ys.length > 2 && empty(t.ys[0], t.ys[1])) t.ys.shift();
    while (t.ys.length > 2 && empty(t.ys[t.ys.length - 2], t.ys[t.ys.length - 1])) t.ys.pop();
    Object.assign(t, { n: t.ys.length, y1: Math.max(...t.ys), y0: Math.min(...t.ys) });
  }
  const framed = tables.filter((t) => t.n > 1 && t.y1 - t.y0 > 10 && hasText(t) && !(t.y1 > page.height * 0.9 && t.y0 < page.height * 0.1)).map(({ x0, y0, x1, y1, n }) => ({ x0, y0, x1, y1, rules: n }));
  // Figures: everything else that has some size, joined when close together
  const clusters: Rect[] = [];
  const inTable = (g: Rect) => framed.some((t) => g.x0 > t.x0 - 3 && g.x1 < t.x1 + 3 && g.y0 > t.y0 - 3 && g.y1 < t.y1 + 3);
  // A tint behind the text, from edge to edge, is not a drawing
  const tints = page.graphics.filter((g) => !g.image && g.x1 - g.x0 > page.width * 0.9 && lines.filter((l) => l.y > g.y0 && l.y < g.y1 && isBoundary(l)).length > 2);
  // Nor is its lower edge, which some journals draw on its own
  const tint = (g: PdfGraphic) => !g.image && tints.some((t) => g.x0 > t.x0 - 1 && g.x1 < t.x1 + 1 && g.x1 - g.x0 > page.width * 0.9 && g.y0 > t.y0 - 1 && g.y1 < t.y1 + 1);
  // A white or coloured box behind one line of text
  const highlight = (g: PdfGraphic) => !g.image && g.y1 - g.y0 < 22 && lines.some((l) => l.words > 2 && l.y > g.y0 && l.y < g.y1 && g.y1 - g.y0 < l.size * 2 && l.x0 < g.x1 && l.x1 > g.x0 && g.x1 - g.x0 < l.x1 - l.x0 + 12 && (page.pageNumber === 1 || isBoundary(l)));
  const highlights = page.graphics.filter(highlight);
  const highlighted = (g: PdfGraphic) => !g.image && highlights.some((h) => h === g || (Math.abs(h.x0 - g.x0) < 1 && Math.abs(h.x1 - g.x1) < 1));
  // The coloured bar of a running header
  const inMargin = (g: PdfGraphic) => !g.image && (g.y0 > page.height * 0.925 || g.y1 < page.height * 0.07);
  // The line across the page that parts two figures, each with its caption beside it
  const isDivider = (g: PdfGraphic) => flat(g) && g.x1 - g.x0 > page.width * 0.8;
  // The white box that a manuscript's caption stands in joins the figures above and below it
  const captions = [...new Set(lines.filter((l) => l.role === 'caption' && l.float).map((l) => l.float as Float))].map((f) => ({ ...extent(f.caption), size: f.caption[0].size }));
  const isCaptionBox = (g: PdfGraphic) => captions.some((c) => g.x0 < c.x0 + 3 && g.x1 > c.x1 - 3 && g.y0 < c.y0 + c.size && g.y1 > c.y1 - c.size && g.y1 - g.y0 < c.y1 - c.y0 + c.size * 2.2);
  const shapes = page.graphics.filter((g) => !inTable(g) && !isCaptionBox(g) && !tint(g) && !isDivider(g) && !highlighted(g) && !inMargin(g)).filter((g) => g.image || Math.max(g.x1 - g.x0, g.y1 - g.y0) > 4).filter((g) => !(flat(g) && g.x1 - g.x0 < page.width * 0.35 && page.graphics.length < 12 && !framed.length));
  for (const g of shapes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))) {
    const c = clusters.find((q) => g.x0 < q.x1 + 10 && g.x1 > q.x0 - 10 && g.y0 < q.y1 + 10 && g.y1 > q.y0 - 10 && !barrier(q, g));
    if (c) Object.assign(c, union(c, g));
    else clusters.push({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 });
  }
  /** Two tables side by side, or a table that only touches a figure, stay separate */
  const apart = (a: Rect, b: Rect) => {
    if (!a.rules && !b.rules) return false;
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    return w < Math.min(a.x1 - a.x0, b.x1 - b.x0) * 0.3 || h < Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.3;
  };
  const out: Rect[] = [...framed];
  for (const c of clusters.filter((q) => q.x1 - q.x0 > 24 && q.y1 - q.y0 > 14)) out.push(c);
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++)
      for (let k = i + 1; k < out.length; k++) {
        const a = out[i];
        const b = out[k];
        if (a.x0 < b.x1 + 4 && b.x0 < a.x1 + 4 && a.y0 < b.y1 + 4 && b.y0 < a.y1 + 4 && !barrier(a, b) && !apart(a, b)) {
          out[i] = union(a, b);
          out.splice(k, 1);
          changed = true;
          break;
        }
      }
  }
  return out;
}

/** Axis labels are often drawn as tiny outlines, letter by letter, a little outside the plot itself. */
function withDrawnLabels(art: Rect, page: PdfPageText, lines: Line[], isBoundary: (l: Line) => boolean, others: Rect[]): Rect {
  const text = lines.filter((l) => l.role === 'caption' || (l.words > 0 && isBoundary(l)));
  const within = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  let grown = art;
  // A round dot, drawn as two arcs, comes as the line between its ends
  const isDot = (g: Rect) => g.y1 - g.y0 < 0.5 && g.x1 - g.x0 > 4 && g.x1 - g.x0 < 10;
  const hasDots = page.graphics.filter(isDot).length > 8;
  const marks = !hasDots ? page.graphics : page.graphics.map((g) => (isDot(g) ? { ...g, y0: g.y0 - (g.x1 - g.x0) / 2, y1: g.y1 + (g.x1 - g.x0) / 2 } : g));
  // Or word by word: "Reaction variable"
  const isWord = (g: Rect) => g.y1 - g.y0 > 4 && g.y1 - g.y0 < 10 && g.x1 - g.x0 < 120;
  const small = marks.filter((g) => !g.image && (Math.max(g.x1 - g.x0, g.y1 - g.y0) < 14 || isWord(g)) && Math.min(g.x1 - g.x0, g.y1 - g.y0) > 0.5
    && !text.some((l) => within(g, extent([l]))) && !others.some((d) => within(g, d)));
  for (let again = true; again; ) {
    again = false;
    for (const g of small) {
      if (g.x0 >= grown.x0 && g.x1 <= grown.x1 && g.y0 >= grown.y0 && g.y1 <= grown.y1) continue;
      if (g.x0 > grown.x1 + 18 || g.x1 < grown.x0 - 18 || g.y0 > grown.y1 + 18 || g.y1 < grown.y0 - 18) continue;
      const next = union(grown, g);
      if (text.some((l) => within(next, extent([l])) && !within(grown, extent([l])))) continue;
      grown = next;
      again = true;
    }
  }
  return grown;
}

/** The names that run up or down beside a drawing's axes. They are no lines of text, so the drawing's box has to reach for them. */
function axisNames(page: PdfPageText, art: Rect, others: Line[], drawings: Rect[]): Rect[] {
  const names: (Rect & { text: string })[] = [];
  for (const it of page.items) {
    if (!it.rotated || !it.str.trim() || it.size > 20) continue;
    const [left, right] = it.isDown ? [0.25, 0.8] : [0.8, 0.25];
    const box = { x0: it.x - it.size * left, x1: it.x + it.size * right, y0: it.isDown ? it.y - it.width : it.y, y1: it.isDown ? it.y : it.y + it.width };
    const name = names.find((n) => box.x0 < n.x1 && box.x1 > n.x0 && box.y0 < n.y1 + it.size && box.y1 > n.y0 - it.size);
    if (name) Object.assign(name, union(name, box), { text: `${name.text} ${it.str}` });
    else names.push({ ...box, text: it.str });
  }
  const away = (a: Rect, b: Rect) => Math.max(a.x0 - b.x1, b.x0 - a.x1, 0);
  return names.filter((n) => {
    // Not the stamp in the margin: "arXiv:2612.17017v1 [astro-ph.GA] 16 Dec 2026", "Downloaded from …"
    if (/arxiv|download|https?:|www\.|doi\b/i.test(n.text) || away(n, art) > 30) return false;
    // Beside the drawing a name keeps to its height; the names of columns stand on it
    if (away(n, art) > 0 ? n.y0 < art.y0 - 15 || n.y1 > art.y1 + 15 : n.y0 > art.y1 + 15 || n.y1 < art.y0 - 15 || n.y1 - n.y0 > 150) return false;
    if (others.some((l) => l.words > 0 && l.y > n.y0 && l.y < n.y1 && l.x1 > n.x0 && l.x0 < n.x1)) return false;
    if (drawings.some((d) => d.y0 < n.y1 && d.y1 > n.y0 && away(n, d) < away(n, art))) return false;
    const reach = union(n, art);
    return !others.some((l) => l.words > 0 && l.y > n.y0 && l.y < n.y1 && l.x1 > reach.x0 + 1 && l.x0 < reach.x1 - 1 && (l.x1 < art.x0 + 2 || l.x0 > art.x1 - 2));
  });
}

/** The drawing next to a narrow caption, with all of its panels */
function panelsBeside(f: Float, cap: Rect, isIndented: boolean, drawings: Rect[], lines: Line[], isBoundary: (l: Line) => boolean): Rect[] {
  // Half a page wide and five lines long, with text above it and not a drawing
  const isBlock = f.caption.length > 4 && cap.y1 - cap.y0 > (cap.x1 - cap.x0) * 0.28 && !drawings.some((d) => d.x0 < cap.x1 - 5 && d.x1 > cap.x0 + 5 && d.y0 - cap.y1 < 60 && cap.y0 - d.y1 < 60);
  if (!isIndented && !isBlock && cap.y1 - cap.y0 <= (cap.x1 - cap.x0) * 0.4) return [];
  const isClear = (a: Rect) => !lines.some((l) => !f.caption.includes(l) && isBoundary(l) && l.y > Math.min(cap.y0, a.y0) && l.y < Math.max(cap.y1, a.y1) && l.x0 < Math.max(cap.x0, a.x1) && l.x1 > Math.min(cap.x1, a.x0));
  for (const side of [drawings.filter((d) => d.x1 < cap.x0 + 4), drawings.filter((d) => d.x0 > cap.x1 - 4)]) {
    const own = side.filter((d) => Math.min(cap.y1, d.y1) - Math.max(cap.y0, d.y0) > Math.min(cap.y1 - cap.y0, d.y1 - d.y0) * 0.8);
    if (!own.length) continue;
    for (const d of side) {
      const art = own.reduce(union);
      if (!own.includes(d) && Math.max(d.y0 - art.y1, art.y0 - d.y1) < 30 && Math.max(d.x0 - art.x1, art.x0 - d.x1) < 40 && isClear(union(art, d))) own.push(d);
    }
    const art = own.reduce(union);
    // The names of the axes can stand between a caption that keeps to its part of the column and the drawing
    if (Math.max(art.x0 - cap.x1, cap.x0 - art.x1) < (isIndented ? 90 : 36) && Math.min(cap.y1, art.y1) - Math.max(cap.y0, art.y0) > Math.min(cap.y1 - cap.y0, art.y1 - art.y0) * 0.8 && isClear(art)) return own;
  }
  return [];
}

/** Matches captions with drawings: nearest first, with nothing readable in between. */
function assignDrawings(floats: Float[], drawings: Rect[], lines: Line[], columns: Column[], isBoundary: (l: Line) => boolean, earlier: Float[]): Map<Float, Rect[]> {
  const result = new Map<Float, Rect[]>();
  // A page of a manuscript that holds one figure and its number
  if (floats.length === 1 && floats[0].kind === 'figure' && drawings.length && !lines.some((l) => l.words > 3 && !floats[0].caption.includes(l))) return result.set(floats[0], drawings);
  const used = new Set<Rect>();
  type Option = { f: Float; d: Rect; up: boolean; gap: number };
  const options: Option[] = [];
  // Some journals set a narrow caption beside its figure
  for (const f of floats.filter((q) => q.kind === 'figure')) {
    const cap = extent(f.caption);
    // A few lines can be wider than they are high, but they leave a part of their column to the figure
    const column = columns[f.col];
    const isIndented = f.col !== 0 && f.caption.length > 1 && Math.max(cap.x0 - column.x0, column.x1 - cap.x1) > (column.x1 - column.x0) * 0.2;
    const beside = panelsBeside(f, cap, isIndented, drawings.filter((d) => !used.has(d)), lines, isBoundary);
    if (!beside.length) continue;
    beside.forEach((d) => used.add(d));
    f.beside = true;
    result.set(f, beside);
  }
  for (const f of floats.filter((q) => !q.beside)) {
    const cap = extent(f.caption);
    for (const d of drawings) {
      const overlap = Math.min(cap.x1, d.x1) - Math.max(cap.x0, d.x0);
      if (overlap < Math.min(cap.x1 - cap.x0, d.x1 - d.x0) * 0.3) continue;
      const holds = d.y0 < cap.y0 && d.y1 > cap.y1 - 2;
      const up = !holds && (d.y0 + d.y1) / 2 > (cap.y0 + cap.y1) / 2;
      const gap = holds ? 0 : Math.max(0, up ? d.y0 - cap.y1 : cap.y0 - d.y1);
      const lo = up ? cap.y1 : d.y1;
      const hi = up ? d.y0 : cap.y0;
      // "A. Restraint information", over the first rule of a table
      const isHead = (l: Line) => f.kind === 'table' && !up && d.rules !== undefined && gap < l.size * 4 && l.words < 4 && l.role === 'body';
      if (gap > 170 || (!holds && lines.some((l) => !f.caption.includes(l) && !isHead(l) && isBoundary(l) && l.y > lo - 1 && l.y < hi + 1 && l.x1 > Math.max(cap.x0, d.x0) && l.x0 < Math.min(cap.x1, d.x1)))) continue;
      options.push({ f, d, up, gap });
    }
  }
  const habit = (kind: Float['kind']): boolean | null => {
    const past = earlier.filter((e) => e.kind === kind && e.box && e.caption.length);
    const clear = floats.filter((f) => f.kind === kind).map((f) => options.filter((o) => o.f === f)).filter((os) => os.length && os.every((o) => o.up === os[0].up)).map((os) => os[0].up);
    const ups = past.filter((e) => e.up).length + clear.filter(Boolean).length;
    const all = past.length + clear.length;
    return all ? ups * 2 > all : null;
  };
  const cost = (o: Option) => {
    const h = habit(o.f.kind);
    // An algorithm's title always stands above it
    const expected = /^Algorithm/.test(o.f.label) ? false : o.f.kind === 'figure' ? (h ?? true) : h;
    return o.gap + (expected !== null && o.up !== expected ? 40 : 0);
  };
  for (const o of options.map((x) => ({ ...x, cost: cost(x) })).sort((a, b) => a.cost - b.cost)) {
    if (used.has(o.d)) continue;
    const have = result.get(o.f);
    // More panels of the same float: beside or beyond the first one
    if (have && o.f.up !== o.up) continue;
    if (have && o.f.kind === 'table' && !have.some((h) => h.y0 < o.d.y1 && h.y1 > o.d.y0)) continue;
    o.f.up = o.up;
    used.add(o.d);
    result.set(o.f, [...(have || []), o.d]);
  }
  // Parts of a table under its first rules, down to the next caption or text
  for (const f of floats) {
    const own = f.kind === 'table' && !f.up ? result.get(f) : undefined;
    for (let grown = Boolean(own?.some((d) => d.rules)); grown && own; ) {
      const art = own.reduce(union);
      const next = drawings.find((d) => !used.has(d) && d.rules && d.y1 < art.y0 + 3 && Math.abs(d.x0 - art.x0) < 6 && Math.abs(d.x1 - art.x1) < 6
        && !lines.some((l) => l.y < art.y0 && l.y > d.y1 && l.x1 > art.x0 && l.x0 < art.x1 && isBoundary(l)));
      if (next) {
        used.add(next);
        own.push(next);
      }
      grown = next !== undefined;
    }
  }
  // Rows of panels further away from the caption join the row they continue
  for (let grown = true; grown; ) {
    grown = false;
    for (const f of floats) {
      const own = f.kind === 'figure' && !f.beside && !/^Algorithm/.test(f.label) ? result.get(f) : undefined;
      if (!own) continue;
      const art = own.reduce(union);
      const next = drawings.find((d) => {
        if (used.has(d) || (d.rules && floats.some((o) => o.kind === 'table'))) return false;
        const gap = f.up ? d.y0 - art.y1 : art.y0 - d.y1;
        const overlap = Math.min(art.x1, d.x1) - Math.max(art.x0, d.x0);
        const beside = Math.min(art.y1, d.y1) - Math.max(art.y0, d.y0) > (d.y1 - d.y0) * 0.5;
        const [lo, hi] = f.up ? [art.y1, d.y0] : [d.y1, art.y0];
        return (beside && overlap > (d.x1 - d.x0 < (art.x1 - art.x0) * 0.6 && f.col === 0 ? -45 : -30)) || (!beside && gap > -30 && gap < 45 && overlap > Math.min(art.x1 - art.x0, d.x1 - d.x0) * 0.3
          && !lines.some((l) => isBoundary(l) && l.y > lo - 1 && l.y < hi + 1 && l.x1 > Math.max(art.x0, d.x0) && l.x0 < Math.min(art.x1, d.x1)));
      });
      if (!next) continue;
      used.add(next);
      result.set(f, [...own, next]);
      grown = true;
    }
  }
  return result;
}
