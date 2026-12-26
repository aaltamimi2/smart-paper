import type { Column } from './pdfColumns.ts';
import { EQ_NUMBER, type Line, makeLine, MATH_CHAR, NAMED_HEADING, NUMBERED_HEADING, type PdfGraphic } from './pdfLines.ts';

/** "Ada Example1,†,‡" on a title page: the marks point to addresses and notes */
const AUTHOR_WITH_MARKS = /^\p{Lu}[\p{L}.’'-]*(?:\s\p{Lu}[\p{L}.’'-]*)+\s?(?:[\d,∗*§¶\s]*[†‡§¶∗*][\d,†‡§¶∗*\s]*)$/u;

/**
 * Groups the scattered pieces of a displayed equation (numerator, root, limits, number) into one
 * line with the role 'equation'. Everything else passes through unchanged.
 */
export function mergeEquations(lines: Line[], columns: Column[], bodySize: number, leading: number): Line[] {
  const out: Line[] = lines.filter((l) => l.role !== 'body');
  const body = lines.filter((l) => l.role === 'body');
  const isSeed = (l: Line) => {
    const c = columns[l.col];
    const width = c.x1 - c.x0;
    const indented = l.x0 > c.x0 + bodySize * 1.2;
    const strongMath = l.math > 0.28 || (/[=≤≥≈∼∝∈→←<>]/.test(l.text) && l.words <= 3);
    if (l.size < bodySize * 0.85 && l.words > 0) return false;
    if (/^[•\-–*◦▪]/.test(l.text) || AUTHOR_WITH_MARKS.test(l.text)) return false;
    if (EQ_NUMBER.test(l.text) && l.x1 > c.x1 - bodySize * 2 && l.text.length < 9) return true;
    if (!indented) {
      // Full-width equations touch the margin; accept only when nearly all of the line is mathematics
      return l.math > 0.45 && l.words <= 1 && (l.x1 - l.x0 > width * 0.5 || EQ_NUMBER.test(l.text));
    }
    if (l.words > 3) return EQ_NUMBER.test(l.text) && l.math > 0.3;
    return strongMath || (EQ_NUMBER.test(l.text) && MATH_CHAR.test(l.text));
  };
  const seeds = body.filter(isSeed);
  const rest = new Set(body.filter((l) => !seeds.includes(l)));
  const groups: Line[][] = [];
  const near = (a: Line, b: Line) => {
    if (a.col !== b.col) return false;
    const vGap = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top);
    if (vGap > leading * 0.62) return false;
    // Nothing but the group may lie between the two
    return ![...rest].some((r) => r.col === a.col && r.words > 2 && r.y < Math.max(a.y, b.y) - 1 && r.y > Math.min(a.y, b.y) + 1);
  };
  for (const s of seeds.sort((a, b) => b.y - a.y)) {
    const hits = groups.filter((g) => g.some((l) => near(l, s)));
    if (!hits.length) groups.push([s]);
    else {
      hits[0].push(s);
      for (const h of hits.slice(1)) {
        hits[0].push(...h);
        groups.splice(groups.indexOf(h), 1);
      }
    }
  }
  // A numerator goes with the equation that its fraction bar runs through, not with the one above
  const bars = lines[0]?.sheet.graphics.filter((b) => !b.image && b.y1 - b.y0 < 1.6 && b.x1 - b.x0 > 4 && b.x1 - b.x0 < 300) ?? [];
  const spans = (g: Line[], y: number) => y < Math.max(...g.map((l) => l.top)) && y > Math.min(...g.map((l) => l.bottom));
  const ownBar = (l: Line) => bars
    .filter((b) => b.x0 < l.x1 && b.x1 > l.x0 && b.x0 - 4 < l.x0 && Math.abs(l.y - b.y0) < bodySize * 2.2)
    .sort((a, b) => Math.abs((l.top + l.bottom) / 2 - a.y0) - Math.abs((l.top + l.bottom) / 2 - b.y0))[0];
  const hasNumber = (g: Line[]) => g.some((l) => EQ_NUMBER.test(l.text));
  const isWithin = (l: Line, bar: PdfGraphic) => l.x0 > bar.x0 - 4 && l.x1 < bar.x1 + 4;
  for (const g of groups) {
    // Pull in the small loose pieces: limits, denominators, "if", braces
    for (let grown = true; grown; ) {
      grown = false;
      const top = Math.max(...g.map((l) => l.top));
      const bottom = Math.min(...g.map((l) => l.bottom));
      const c = columns[g[0].col];
      for (const l of rest) {
        if (l.col !== g[0].col || l.words > 4 || NAMED_HEADING.test(l.text)) continue;
        const relation = /[=≈≡≤≥]/.test(l.text) && l.words <= 2 && l.math > 0 && l.x1 - l.x0 < (c.x1 - c.x0) * 0.6;
        // The part of an equation left of a tall bracket, and what stands over or under a fraction bar
        const beside = relation && l.y < top && l.y > bottom && g.some((o) => o.x0 > l.x0 && o.x1 > l.x1);
        const bar = ownBar(l);
        const onBar = bar !== undefined && (l.words <= 1 ? l.text.length < 60 || isWithin(l, bar) : isWithin(l, bar) && !/\p{Ll}{4,}/u.test(l.text.replace(/\\\p{L}+/gu, ''))) && spans(g, bar.y0);
        if (bar && !onBar && groups.some((h) => h !== g && h[0].col === l.col && spans(h, bar.y0))) continue;
        // The end of an equation, right behind the rest of it: "≈ (1 + Σ" and "P(E, r)) P"
        const [before] = g.filter((o) => !EQ_NUMBER.test(o.text) && o.x0 < l.x0).sort((a, b) => b.x1 - a.x1);
        const behind = l.words <= 3 && l.math > 0 && l.y < top && l.y > bottom && before !== undefined && l.x0 > before.x1 - l.size && l.x0 < before.x1 + l.size * 1.5 && l.x1 - l.x0 < (c.x1 - c.x0) * 0.4;
        if (beside || onBar || behind) {
          g.push(l);
          rest.delete(l);
          grown = true;
          continue;
        }
        const inside = l.y < top + leading * 0.35 && l.y > bottom - leading * 0.35;
        const flushText = l.x0 < c.x0 + bodySize && l.words > 0 && l.math < 0.4;
        if (l.words > 2 && l.size < bodySize * 0.95) continue;
        if (!inside || flushText || l.bold && NUMBERED_HEADING.test(l.text)) continue;
        g.push(l);
        rest.delete(l);
        grown = true;
      }
    }
    // Letters and signs left alone between this equation and the text around it are parts of it
    for (const l of [...rest]) {
      if (l.col !== g[0].col || l.words > 0 || l.text.length > 8 || NAMED_HEADING.test(l.text) || l.x0 < columns[l.col].x0 + bodySize) continue;
      const from = g.reduce((a, o) => (Math.abs(o.y - l.y) < Math.abs(a.y - l.y) ? o : a));
      if (Math.abs(from.y - l.y) > leading * 2.6) continue;
      // Of two numbered equations, the one on its line has it
      if (hasNumber(g) && groups.some((h) => h !== g && hasNumber(h) && h.some((o) => o.col === l.col && Math.abs(o.y - l.y) < Math.min(leading * 0.5, Math.abs(from.y - l.y))))) continue;
      const between = [...rest].some((r) => r !== l && r.col === l.col && r.words > 2 && r.y < Math.max(from.y, l.y) && r.y > Math.min(from.y, l.y));
      const bar = ownBar(l);
      if (between || (bar && groups.some((h) => h !== g && h[0].col === l.col && spans(h, bar.y0)))) continue;
      g.push(l);
      rest.delete(l);
    }
    // Limits gathered as a formula of their own go back to the one they overlap
    const other = groups.slice(groups.indexOf(g) + 1).find((h) => h[0].col === g[0].col && Math.max(Math.min(...g.map((l) => l.bottom)), Math.min(...h.map((l) => l.bottom))) < Math.min(Math.max(...g.map((l) => l.top)), Math.max(...h.map((l) => l.top))) && !(hasNumber(g) && hasNumber(h)));
    if (other) {
      other.push(...g);
      continue;
    }
    const text = g.map((l) => l.text).join(' ');
    // Loose symbols with no relation or number are more likely part of a drawing or a stray mark
    const worthy = /[=≤≥≈∼∝∈→←<>:]/.test(text) || hasNumber(g) || g.length > 1;
    if (!worthy) {
      g.forEach((l) => rest.add(l));
      continue;
    }
    // Several numbered equations stacked in one group are separate equations
    for (const part of splitByNumber(g, (l) => ownBar(l)?.y0 ?? l.y)) {
      out.push(joinPieces(part, bodySize));
    }
  }
  takeLoneNumbers(out, rest, bodySize, leading);
  return [...out, ...rest];
}

/** One line of an equation's pieces */
function joinPieces(part: Line[], bodySize: number): Line {
  const items = [...part].sort((a, b) => (Math.abs(a.y - b.y) > bodySize * 0.5 ? b.y - a.y : a.x0 - b.x0));
  const joined = makeLine(items.flatMap((l) => l.items), part[0].sheet);
  joined.col = part[0].col;
  joined.role = 'equation';
  joined.x0 = Math.min(...part.map((l) => l.x0));
  joined.x1 = Math.max(...part.map((l) => l.x1));
  joined.top = Math.max(...part.map((l) => l.top));
  joined.bottom = Math.min(...part.map((l) => l.bottom));
  joined.y = (joined.top + joined.bottom) / 2;
  joined.text = items.map((l) => l.text).join(' ');
  joined.parts = items;
  return joined;
}

/** A number that some journals print lower than its equation, or beside a line that reads like text, belongs to that. */
function takeLoneNumbers(out: Line[], rest: Set<Line>, bodySize: number, leading: number): void {
  const isAlone = (l: Line) => l.role === 'equation' && l.text.replace(/\s/g, '') === l.text.match(EQ_NUMBER)?.[0].replace(/\s/g, '');
  for (const n of out.filter(isAlone)) {
    const beside = [...rest].filter((l) => l.col === n.col && l.x1 < n.x0 && l.words < 4 && MATH_CHAR.test(l.text) && Math.abs(l.y - n.y) < leading * 0.6);
    const above = out.filter((l) => l !== n && l.role === 'equation' && l.col === n.col && l.y > n.y).sort((a, b) => a.y - b.y)[0];
    const isNext = above && !EQ_NUMBER.test(above.text) && above.bottom - n.top < leading * 1.3 && ![...rest].some((l) => l.col === n.col && l.words > 2 && l.y < above.y && l.y > n.y);
    const own = beside.length ? beside : isNext ? [above] : [];
    if (!own.length) continue;
    own.forEach((l) => rest.delete(l));
    out.splice(out.indexOf(n), 1, joinPieces([...own, n].flatMap((l) => l.parts ?? [l]), bodySize));
    if (own[0] === above) out.splice(out.indexOf(above), 1);
  }
}

/** Gives each numbered equation its lines; a numerator goes where its fraction bar is, at the height that `levelOf` tells */
function splitByNumber(g: Line[], levelOf: (l: Line) => number): Line[][] {
  // "(0)" in a limit is not the number at the right edge
  const right = Math.max(...g.map((l) => l.x1));
  const numbers = g.filter((l) => EQ_NUMBER.test(l.text) && l.x1 > right - l.size * 1.5).sort((a, b) => b.y - a.y);
  if (numbers.length < 2) return [g];
  const parts: Line[][] = numbers.map(() => []);
  for (const l of g) {
    let best = 0;
    const y = numbers.includes(l) ? l.y : levelOf(l);
    numbers.forEach((n, i) => {
      if (Math.abs(n.y - y) < Math.abs(numbers[best].y - y)) best = i;
    });
    parts[best].push(l);
  }
  return parts.filter((p) => p.length);
}
