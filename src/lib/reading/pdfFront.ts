import { NAME, readNames, tidyNames } from './authors.ts';
import { AFFILIATION, type Line, NUMBERED_HEADING, type PdfPageText, plainText, plainWords, startsWithMark } from './pdfLines.ts';

const isAbstractTitle = (l: Line) => /^(abstract|summary)\b/i.test(l.text);
const inRows = (lines: Line[]) => lines.sort((a, b) => (Math.abs(a.y - b.y) < 2 ? a.x0 - b.x0 : b.y - a.y));

export function markFrontMatter(first: Line[], bodySize: number, page: PdfPageText | undefined, overleaf: Line[] = []): { title: string; authors: string } {
  if (!page) return { title: '', authors: '' };
  const start = first.findIndex((l) => isAbstractTitle(l) || /^(?:1|I)\.?\s+introduction\b/i.test(l.text) || /^introduction$/i.test(l.text));
  const upper = first.filter((l, i) => l.role === 'body' && l.y > page.height * 0.45 && (start < 0 || i < start));
  const biggest = Math.max(0, ...upper.map((l) => l.size));
  const plainTitle = biggest < bodySize * 1.15;
  const titleLines = plainTitle ? titleOfManuscript(upper, start, page) : upper.filter((l) => l.size > biggest * 0.93 && (l.bold || !upper.some((o) => o.bold && o.size > biggest * 0.93 && o.y > l.y)));
  if (!titleLines.length) return { title: '', authors: '' };
  // "coarse-" / "grained"
  const title = titleLines.map((l) => l.text).join('\n').replace(/(?<=\p{L}-)\n(?=\p{L})(?!(?:and|or)\b)/gu, '').replace(/\s+/g, ' ').trim();
  const titleEnd = Math.min(...titleLines.map((l) => l.y));
  const between = inRows(upper.filter((l) => !titleLines.includes(l) && l.y < titleEnd));
  if (start >= 0) {
    const label = first[start];
    const abstract = isAbstractTitle(label) ? [] : unnamedAbstract(first.slice(0, start).filter((l) => l.y < titleEnd));
    if (abstract.length) abstract[0].opensAbstract = true;
    first.slice(0, start).forEach((l) => {
      if ((l.role === 'body' || l.role === 'equation') && !abstract.includes(l)) l.role = 'front';
    });
    // Buttons and notes beside the authors come later in reading order when the page has two columns
    if (isAbstractTitle(label)) first.forEach((l) => {
      if (l.role === 'body' && l.y > label.y + bodySize * 0.5 && Math.abs(l.size - bodySize) > 0.6) l.role = 'front';
    });
    // Keywords in a narrow column beside the abstract
    if (isAbstractTitle(label) && label.x0 > page.width * 0.25) first.forEach((l) => {
      if (l.role === 'body' && l.x1 < label.x0 - 3 && l.size < bodySize * 0.95 && first.some((o) => o.x0 >= label.x0 - 3 && o.y < l.y + 2 && o.words >= 4 && Math.abs(o.size - bodySize) > 0.6)) l.role = 'front';
    });
  } else {
    titleLines.forEach((l) => (l.role = 'front'));
    // No "Abstract" on the page: the text starts with the first real sentence, or the first section
    const below = first.filter((l) => l.role === 'body' && l.y < titleEnd).sort((a, b) => b.y - a.y);
    let at = below.findIndex((l) => looksNumbered(l) || (plainWords(l.text) >= 5 && l.x1 - l.x0 > page.width * 0.35 && l.size < biggest * 0.8 && !AFFILIATION.test(l.text)));
    // The line above can be full of names and still begin the sentence: "Sigma Receptor 1 is a member of the"
    const beginsAbove = (l: Line, o?: Line) => o !== undefined && !looksNumbered(l) && !looksNumbered(o) && o.font === l.font && Math.abs(o.size - l.size) < 0.3 && Math.abs(o.x0 - l.x0) < 2 && o.y - l.y < l.size * 1.7 && plainWords(o.text) > 1 && !AFFILIATION.test(o.text);
    while (at > 0 && beginsAbove(below[at], below[at - 1])) at--;
    const opening = below[at];
    if (opening) {
      first.forEach((l) => {
        if ((l.role === 'body' || l.role === 'equation' || l.role === 'footnote') && l.y > opening.y + 2) l.role = 'front';
      });
      const block = first.filter((l) => l.role === 'body' && l.words >= 4);
      const same = (l: Line) => l.bold === opening.bold && Math.abs(l.size - opening.size) < 0.4;
      // Set apart from the running text below it, it is the abstract
      if (!looksNumbered(opening) && block.filter(same).length > 2 && (opening.bold || Math.abs(opening.size - bodySize) > 0.4 || opening.styled) && block.some((l) => !same(l))) opening.opensAbstract = true;
    }
  }
  for (const l of first) if ((l.role === 'body' || l.role === 'footnote') && l.text.length < 90 && /^(?:e-?mails?|electronic mail|corresponding authors?)\b.*@/i.test(l.text)) l.role = 'front';
  // Addresses, dates and licences in small print at the foot of the page
  const prose = first.filter((l) => l.role === 'body' && l.words >= 3 && Math.abs(l.size - bodySize) < 0.6);
  if (prose.length > 3) {
    const foot = Math.min(...prose.map((l) => l.y));
    first.forEach((l) => {
      if (l.role === 'body' && l.y < foot && l.size < bodySize * 0.9) l.role = 'front';
    });
  }
  const found = between
    .filter((l) => !/^(?:read online|cite this|access|metrics|open|article|published|received|accepted)\b/i.test(l.text) && !l.opensAbstract && plainWords(l.text) < 5 && !looksNumbered(l) && !/:$|^(?:fax|phone|tel)\b|^(?:supporting information|running title|key ?words)\b/i.test(l.text) && (l.size >= bodySize * 0.85 || isNameList(l.text)) && !/@|universit|institut|department|laborator|school|college|research|inc\.|google|openai|microsoft|\d{4,}|https?\s*:|www\.|openreview|\bgroup\b/i.test(l.text))
    .map((l) => withoutMarks(l).replace(/[∗†‡*§¶]/g, '').replace(/\s+/g, ' ').replace(/\s?,(?:\s?,)*/g, ',').trim())
    .filter((s) => /\p{Lu}\p{Ll}+/u.test(s) && s.length < 160);
  // "Check for updates" and "eLife Assessment" stand among the names in some journals
  const names = found.some((s) => isNames(s)) ? found.filter(isNames) : found;
  const listed = names.slice(0, 12).reduce((all, name) => (!all ? name : /(?:^|[\s.,])\p{Lu}\.$/u.test(all) ? `${all} ${name}` : `${all}, ${name}`), '').replace(/\s+,/g, ',').replace(/,\s*,/g, ',');
  const below = inRows(first.filter((l, i) => !titleLines.includes(l) && l.y < titleEnd && (start < 0 || i < start)));
  const running = runningNames([...below, ...inRows([...overleaf])], new Set(between));
  return { title, authors: running.length > 1 && running.length >= readNames(listed).names.length ? running.join(', ') : tidyNames(listed.split(',')).join(', ') };
}

/** The marks after a short name can outnumber its letters */
const nameSize = (l: Line): number => Math.max(...l.items.filter((it) => /\p{L}{2}/u.test(it.str)).map((it) => it.size), l.size);

/** The letters of a line without the small marks after the names, which point to addresses and notes */
const withoutMarks = (l: Line, instead = ' '): string => {
  const size = nameSize(l);
  return plainText(l.items.map((it) => (!it.str.trim() || (it.size > size * 0.85 && !/^[\d∗†‡*,§¶\s–-]+$/.test(it.str)) ? it : { ...it, str: /,\s*$/.test(it.str) ? ',' : instead })), l.size);
};

/** The names of a list that runs on from line to line, as in most journals, whatever its length */
function runningNames(lines: Line[], starts: Set<Line>): string[] {
  let best: string[] = [];
  lines.forEach((start, from) => {
    if (!starts.has(start) || AFFILIATION.test(start.text) || !/^\p{Lu}/u.test(start.text) || (from > 0 && Math.abs(lines[from - 1].y - start.y) < 2)) return;
    let text = '';
    let last = start;
    const next = lines.find((l) => l.page > start.page);
    const goesOver = next !== undefined && next.font === start.font && Math.abs(nameSize(next) - nameSize(start)) < 0.6;
    for (const l of lines.slice(from)) {
      if (/^[\d,∗*†‡§¶\s]+$/.test(l.text)) {
        text += ',';
        continue;
      }
      const isInBrackets = text.lastIndexOf('[') > text.lastIndexOf(']');
      const isAddress = !isInBrackets && !/\[/.test(l.text) && (AFFILIATION.test(l.text) || (startsWithMark(l) && /^[\d∗†‡*§¶a-z]\s?\p{Lu}/u.test(l.text)));
      // What stands under the names on the first page doesn't end them where they go on overleaf
      if (goesOver && l.page === start.page && l.font !== start.font) continue;
      if (l.font !== start.font || Math.abs(nameSize(l) - nameSize(start)) > 0.6 || last.y - l.y > l.size * 2.6 || isAddress) break;
      text += ` ${withoutMarks(l, ',')}`;
      last = l;
    }
    const { names, others } = readNames(text);
    if (names.length > best.length && others.length <= names.length * 0.12) best = names;
  });
  return best;
}

/** "Ada Example^a, Bo C. Sample^b, and Cy de Test", which some journals print smaller than the text */
const isNameList = (text: string): boolean => {
  const names = text.replace(/[\d∗*†‡§¶]/g, '').split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s+&\s+/).filter((n) => n.length > 2);
  return names.length > 1 && names.every((n) => NAME.test(n) && /\s/.test(n));
};
/** A line that holds nothing but names, of which the first and last can go on in the next line */
const isNames = (text: string, _i?: number, all: string[] = []): boolean => {
  const parts = text.replace(/[\s,]+(?:and|&)[\s,]*$/, '').split(/\s*[,;]\s*(?:(?:and|&)\s+)?|(?:^|\s+)(?:and|&)\s+/).map((n) => n.trim()).filter(Boolean);
  // "… and Isabella" / "Daidone"
  const goesOn = /(?:and|,)\s+\p{Lu}\p{Ll}+$/u.test(all[all.indexOf(text) - 1] ?? '');
  return parts.every((n) => NAME.test(n)) && (goesOn || parts.some((n) => /\s/.test(n)));
};

/** Physical Review and others print the abstract under the authors without calling it one: the longest run of full sentences. */
function unnamedAbstract(lines: Line[]): Line[] {
  let best: Line[] = [];
  let run: Line[] = [];
  const close = () => {
    const text = run.map((l) => l.text).join(' ');
    const addresses = run.filter((l) => AFFILIATION.test(l.text)).length;
    if (run.length > 3 && run.length > best.length && /[.!?]\s+\p{Lu}/u.test(text) && /[.!?]$/.test(text) && addresses < run.length * 0.4) best = run;
    run = [];
  };
  for (const l of lines) {
    const last = run[run.length - 1];
    if (last && (Math.abs(l.size - last.size) > 0.4 || last.y - l.y > l.size * 1.9 || last.y <= l.y)) close();
    if (run.length ? l.words > 0 : plainWords(l.text) >= 3 && !AFFILIATION.test(l.text)) run.push(l);
  }
  close();
  return best;
}

/** A manuscript's title is as small as its text: the first lines of the page, up to a gap or the end of the bold. */
function titleOfManuscript(found: Line[], start: number, page: PdfPageText): Line[] {
  const upper = [...found].sort((a, b) => b.y - a.y);
  const top = upper[0];
  // Only a page that names its authors' institutions, or an abstract below, opens a paper
  if (!top || (top.words < 1 && !/\p{Lu}{4}/u.test(top.text)) || top.y < page.height * 0.7 || !(start > 0 || upper.some((l) => l !== top && AFFILIATION.test(l.text)))) return [];
  const out = [top];
  for (const l of upper.slice(1)) {
    const last = out[out.length - 1];
    const gap = last.y - l.y;
    if (l.bold !== top.bold || Math.abs(l.size - top.size) > 0.6 || out.length > 3 || gap > top.size * 2.6 || (out.length > 1 && gap > (out[0].y - out[1].y) * 1.3) || (!top.bold && /\d,\s|\p{L}\d/u.test(l.text) && plainWords(l.text) < 2)) break;
    out.push(l);
  }
  return out;
}

const looksNumbered = (l: Line) => (l.bold || l.styled === true) && NUMBERED_HEADING.test(l.text) && /^S?\d/.test(l.text) && !/^\d+ ?(?:[✉∗*†‡&,]|and\b)/.test(l.text) && l.text.length < 90;

/** Footnotes that only say where the authors work are not read. */
export function markAffiliations(pages: Line[][]): void {
  for (const lines of pages) {
    const notes = lines.filter((l) => l.role === 'footnote');
    let away = false;
    for (const l of notes) {
      if (startsWithMark(l)) away = /^(?:\d|[a-z]\s)/.test(l.text) && AFFILIATION.test(l.text) && l.words < 8 + (l.text.match(/,/g)?.length ?? 0) * 3;
      if (away) l.role = 'front';
    }
  }
}
