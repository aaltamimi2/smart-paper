import type { ListedPaper, ReadingList, RoadmapPart, RoadmapPath } from '../../types/roadmap';
import { doisIn } from '../published.ts';

/*
 * Reads a list of papers that the reader wrote or got from an AI: Markdown or plain text, with the papers as
 * headings, as numbered or plain items, as rows of a table, or one to a line. Nobody writes such lists the same
 * way, so this takes what it finds, and the archives of papers fill in the rest.
 */

export const MOST_STEPS = 300;
const LONGEST_NAME = 160;
const LONGEST_TITLE = 300;
const LONGEST_ENTRY = 400;
const LONGEST_NOTE = 800;
const LONGEST_WHY = 4000;
/** Fewer papers than this may be a list within the list */
const FEWEST = 3;

/* ------------------------------------------------------------ Markdown */

/** A link with its address, which may have brackets in it as some DOIs do */
const LINK = /!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/g;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const BULLET = /^\s*[-*•]\s+/;
const TICK_BOX = /^\s*\[([ xX])\]\s*/;

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** Changes a text and leaves its formulas alone */
function besidesMath(text: string, change: (text: string) => string): string {
  const formulas: string[] = [];
  const kept = text.replace(/\$[^$\n]+\$/g, (formula) => `\u0001${formulas.push(formula) - 1}\u0002`);
  return change(kept).replace(/\u0001(\d+)\u0002/g, (_, i) => formulas[Number(i)]);
}

const withoutItalics = (text: string) => text.replace(/(?<![\w*])\*(?![\s*])([^*\n]+?)\*(?![\w*])/g, '$1').replace(/(?<![\w_])_(?![\s_])([^_\n]+?)_(?![\w_])/g, '$1');

/** The words alone, with their formulas */
const bare = (text: string) =>
  besidesMath(text.replace(LINK, '$1'), (t) => withoutItalics(t.replace(/(\*\*|__)(?=\S)(.+?)\1/g, '$2').replace(/`/g, '')))
    .replace(/\s+/g, ' ')
    .trim();

/** Text that is shown with its bold words */
const prose = (text: string) => besidesMath(text.replace(LINK, '$1'), withoutItalics).replace(/[ \t]+/g, ' ').trim();

const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim());

interface Table {
  /** The lines it stands on */
  from: number;
  to: number;
  head: string[];
  rows: string[][];
}

function tablesIn(lines: string[]): Table[] {
  const tables: Table[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].includes('|') || !TABLE_RULE.test(lines[i]) || !lines[i - 1].includes('|')) continue;
    let to = i;
    while (lines[to + 1]?.includes('|')) to++;
    tables.push({ from: i - 1, to, head: cellsOf(lines[i - 1]).map(bare), rows: lines.slice(i + 1, to + 1).map(cellsOf) });
    i = to;
  }
  return tables;
}

/* ------------------------------------------------------------ Citations */

const YEAR = /(?<![\d.\/])(?:19|20)\d\d(?![\d\/])/;
const ARXIV = /arxiv(?:\.org\/(?:abs|pdf|html)\/|[\s.:]*)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/i;

function idsIn(text: string): Pick<ListedPaper, 'doi' | 'arxiv' | 'pmcid'> {
  let open = text.replace(LINK, ' $1 $2 ').replace(/[`*]/g, ' ');
  try {
    open = decodeURIComponent(open);
  } catch {
    // A percent sign that is only that
  }
  const [doi] = doisIn(open);
  const arxiv = open.match(ARXIV)?.[1].toLowerCase();
  const pmcid = open.match(/\bPMC\d{4,9}\b/i)?.[0].toUpperCase();
  return { ...(doi && !doi.startsWith('10.48550/arxiv') && { doi }), ...(arxiv && { arxiv }), ...(pmcid && { pmcid }) };
}

const looksLikePaper = (text: string) => YEAR.test(text) || Object.keys(idsIn(text)).length > 0;

/** "Vaswani et al.", "Hossein, A.; Deserno, M." or "Kaplan & Amodei", and not "Growth of E. coli" */
const looksLikeAuthors = (text: string) =>
  /\bet al\b/i.test(text) ||
  /(?<!\p{L})\p{Lu}\.\s*(?:-?\p{Lu}|[,;&]|$|and\b|et\b)/u.test(text) ||
  /^\p{Lu}[\p{L}'’-]+(?:,\s+\p{Lu}[\p{L}'’-]+)*,?\s+(?:&|and)\s+\p{Lu}[\p{L}'’-]+$/u.test(text.trim());

const trimmed = (text: string) => text.replace(/^[\s.,:;—–\-(]+|[\s,:;—–\-(]+$/g, '').trim();
/** A title without the full stop that ends it in a citation */
const asTitle = (text: string) => trimmed(bare(text)).replace(/(?<!\.)\.$/, '');
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

const IN_BRACKETS_WITH_YEAR = /\s*\(([^()]*?)[\s,]*(?<!\d)((?:19|20)\d\d)[a-z]?(?:[,;][^()]*)?\)/;
/** Words that are set off: bold, in quotes, a link or italic */
const SET_OFF = /\*\*(?=\S)(.+?)\*\*|"([^"]+)"|“([^”]+)”|\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))*\)|(?<![\w*])\*(?![\s*])([^*]+?)\*(?!\w)|(?<!\w)_([^_]+?)_(?!\w)/;
const LEADING = new RegExp(`^(?:${SET_OFF.source})`);

/** Up to its end, which the dot of "E. coli" is not */
const FIRST_SENTENCE = /^.+?(?=(?<!(?<!\p{L})\p{Lu})[.?!](?:\s|$)|\s[—–]\s|\s\*|$)/u;

type Citation = Partial<Pick<ListedPaper, 'title' | 'isGuess' | 'authors' | 'year' | 'venue' | 'doi' | 'arxiv' | 'pmcid'>> & {
  /** What stands behind it */
  rest: string;
};

/** The parts of a line that names a paper, in whatever order they are */
function readCitation(line: string): Citation {
  const text = line.trim();
  const ids = idsIn(text);
  const year = Number(text.match(IN_BRACKETS_WITH_YEAR)?.[2] ?? text.replace(LINK, '$1').match(YEAR)?.[0]) || undefined;
  const known = { ...ids, ...(year && { year }) };
  const authorsIn = (part = '') => {
    const names = trimmed(bare(part).replace(/^by\s+/i, ''));
    return looksLikeAuthors(names) || /^\p{Lu}[\p{L}'’-]+$/u.test(names) ? { authors: names } : {};
  };
  const pick = (m: RegExpMatchArray | null) => m?.slice(1).find((g) => g !== undefined) ?? '';

  // "**Attention Is All You Need** (Vaswani et al., 2017): …"
  const lead = text.match(LEADING);
  const [, inside = ''] = pick(lead).match(IN_BRACKETS_WITH_YEAR) ?? [];
  const leadWords = bare(pick(lead).replace(IN_BRACKETS_WITH_YEAR, '')).replace(/\.\.$/, '.');
  const leadTitle = asTitle(leadWords);
  if (lead && wordCount(leadTitle) > 1 && !looksLikeAuthors(leadWords) && !/^(?:doi|arxiv|pmc)\b/i.test(leadTitle)) {
    const after = text.slice(lead[0].length);
    const until = after.match(IN_BRACKETS_WITH_YEAR) ?? after.match(YEAR);
    const names = until ? `${after.slice(0, until.index)} ${until[1] ?? ''}` : '';
    return { ...known, title: leadTitle, ...authorsIn(names.trim() ? names : inside), rest: until ? after.slice(until.index! + until[0].length) : after };
  }

  const plain = text.replace(/\*\*/g, '');
  const dated = plain.match(IN_BRACKETS_WITH_YEAR);
  const before = dated ? bare(plain.slice(0, dated.index)) : '';
  if (dated && (looksLikeAuthors(before) || wordCount(before) === 1)) {
    // "Vaswani, A. et al. (2017). Attention is all you need. NeurIPS."
    const after = plain.slice(dated.index! + dated[0].length).replace(/^[\s.,:;—–-]+/, '');
    const chunk = after.match(LEADING);
    const title = chunk ? pick(chunk) : (after.match(FIRST_SENTENCE)?.[0] ?? '');
    const rest = after.slice(chunk ? chunk[0].length : title.length);
    const venue = trimmed(bare(text.match(/\*\s*\*\*([^*]+)\*\*/)?.[1] ?? ''));
    if (title) return { ...known, title: asTitle(title), authors: trimmed(before), ...(venue && !ARXIV.test(venue) && { venue }), rest: venue ? '' : rest };
    return { ...known, authors: trimmed(before), rest };
  }
  const setOff = plain.match(new RegExp(SET_OFF.source.replace(/^\\\*\\\*.+?\|/, '')));
  if (setOff && wordCount(pick(setOff)) >= 3) {
    return { ...known, title: asTitle(pick(setOff)), ...authorsIn(plain.slice(0, setOff.index)), rest: plain.slice(setOff.index! + setOff[0].length) };
  }
  // "Attention Is All You Need (Vaswani et al., 2017) - …"
  if (dated && wordCount(before) > 1) {
    return { ...known, title: asTitle(before), ...authorsIn(dated[1]), rest: plain.slice(dated.index! + dated[0].length) };
  }
  const [first, ...others] = bare(plain).split(/\s+[—–]\s+|\s+-\s+/);
  const title = asTitle(first);
  return title ? { ...known, title, isGuess: true, rest: others.join(' – ') } : { ...known, rest: '' };
}

/* ------------------------------------------------------- What it says of a paper */

const BADGE = /`\s*[✓✔✅→⭐🔓🔒][^`]*`|\s[✓✔✅→]\s*(?:read|done|up next|next)\b.*$/giu;
const IS_READ = /[✓✔✅]\s*(?:read|done)\b/iu;
const LABEL = /^(?:\*\*|__)?\s*(titles?|papers?|authors?|years?|published|venues?|journals?|conferences?|dois?|arxiv|links?|urls?|pdfs?|status)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i;
const WHY_LABEL = /^(?:\*\*|__)?\s*why\b[^:*]{0,40}:?\s*(?:\*\*|__)?\s*:?\s*/i;
/** What stands behind a citation and says where it came out, not why to read it */
const IS_PLACE = /^.{0,90}?\d+\s*(?:\(\d|[,:;]\s*(?:pp?\.?\s*)?[a-z]?\d)/i;

interface Block {
  /** What stands behind the number, for a heading the whole of it */
  first: string;
  isHeading: boolean;
  lines: string[];
  number?: number;
  part?: number;
}

function readBlock({ first, isHeading, lines, part }: Block, number: number): ListedPaper | null {
  let isDone = IS_READ.test(first);
  const untick = (line: string) => {
    if (/x/i.test(line.match(TICK_BOX)?.[1] ?? '')) isDone = true;
    return line.replace(TICK_BOX, '');
  };
  const top = untick(first).replace(BADGE, '').trim();
  const labelled: Record<string, string> = {};
  const others: string[] = [];
  for (const raw of lines) {
    const line = untick(raw.replace(/^\s*>\s?/, '').replace(BULLET, '')).trim();
    if (!line || RULE.test(line) || numbersIn(line).length >= FEWEST) continue;
    const [, label, value] = line.match(LABEL) ?? [];
    if (label) labelled[label.toLowerCase().replace(/s$/, '')] = value;
    else others.push(line);
  }
  // Under a heading the first line names the paper, unless the heading does
  const isNamed = isHeading && others.length > 0 && looksLikePaper(others[0]) && !WHY_LABEL.test(others[0]);
  const naming = isNamed ? others.shift()! : top;
  const cited = readCitation(naming);
  const heading = isNamed ? readCitation(top) : null;
  const headline = isNamed ? asTitle(top) : '';
  const isOwnTitle = !isNamed || !cited.title || Boolean(cited.isGuess);
  const title = bare(labelled.title ?? labelled.paper ?? '') || (isOwnTitle ? (heading?.title ?? cited.title ?? headline) : cited.title!);
  const tags = ['doi', 'arxiv', 'link', 'url', 'pdf'].map((l) => (labelled[l] ? `${l === 'arxiv' ? 'arXiv:' : ''}${labelled[l]}` : '')).join(' ');
  const ids = { ...idsIn(tags), ...heading, ...cited };
  const { doi, arxiv, pmcid } = ids;
  // A line that is a link and nothing else
  const link = others.findIndex((l) => !bare(l.replace(LINK, '').replace(/https?:\S+/g, '')).replace(/[\s·|,.]/g, ''));
  const linked = link >= 0 ? idsIn(others.splice(link, 1)[0]) : {};
  const authors = bare(labelled.author ?? '') || cited.authors || heading?.authors;
  const year = Number(`${labelled.year ?? ''} ${labelled.published ?? ''}`.match(YEAR)?.[0]) || cited.year || heading?.year;
  const venue = bare(labelled.venue ?? labelled.journal ?? labelled.conference ?? '') || cited.venue;
  const behind = prose(trimmed(cited.rest.replace(LINK, ' ')).replace(/^(?:\*\*|\))+/, ''));
  const reasons = others.map((l) => prose(l.replace(WHY_LABEL, '')));
  if (wordCount(behind) >= 5 && !IS_PLACE.test(behind)) reasons.unshift(behind);
  if (!title && !doi && !arxiv && !pmcid) return null;
  const why = reasons.filter(Boolean).join('\n\n');
  // The archives are searched for the author that it begins with
  const entry = bare(`${authors && !bare(naming).startsWith(authors.slice(0, 12)) ? `${authors} ` : ''}${isNamed || naming.length < LONGEST_ENTRY ? naming.replace(LINK, '') : ''} ${isOwnTitle ? title : ''}`);
  return {
    number,
    title: cut(/^\S*(?:\/\/|10\.\d{4,}\/)\S*$/.test(title) || !title ? (arxiv ? `arXiv:${arxiv}` : (doi ?? pmcid ?? title)) : title, LONGEST_TITLE),
    ...(cited.isGuess && !labelled.title && !heading?.title && { isGuess: true }),
    ...(headline && !isOwnTitle && { headline: cut(headline, LONGEST_NAME) }),
    ...(authors && { authors: cut(authors, LONGEST_ENTRY) }),
    ...(year && { year }),
    ...(venue && { venue: cut(venue, LONGEST_NAME) }),
    ...linked,
    ...(doi && { doi }),
    ...(arxiv && { arxiv }),
    ...(pmcid && { pmcid }),
    entry: (entry || title).slice(0, LONGEST_ENTRY),
    ...(why && { why: cut(why, LONGEST_WHY) }),
    ...(isDone && { isDone }),
    ...(part !== undefined && { part }),
  };
}

/* ------------------------------------------------------------ Layouts */

/** "### #4 — The Curvature Elasticity Functional", also where copying took the Markdown away */
const NUMBERED_HEADING = /^(?:(#{1,6})\s+)?(\[[ xX]\]\s*)?(?:\*\*)?(?:(?:paper|rank|no\.?)\s*)?(#)?(\d{1,3})(?!\d)\s*([.):]|[—–-](?=\s))?\s*(.*)$/i;
const NUMBERED_ITEM = /^\s{0,3}(\*\*)?\[?(\d{1,3})[.)\]](?:\*\*)?\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
const PLAIN_PART = /^(?:\*\*)?(?:tier|part|phase|stage|level|module|week|section|chapter|unit|block)s?\s+(?:\d{1,2}|[ivx]{1,4})\b[^|]{0,140}$/i;
const BOLD_LINE = /^\*\*([^*]+)\*\*:?$/;

/** The papers that a line names by their numbers, as in "#3 → #8 → #9" */
const numbersIn = (line: string) => [...line.matchAll(/#(\d{1,3})\b/g)].map((m) => Number(m[1]));

type Marks = Map<number, { first: string; isHeading: boolean; number?: number }>;

/** Headings with a number. Where parts have one too, those of the level that names papers count. */
function headingsOf(lines: string[]): Marks {
  const levels = new Map<number, Marks>();
  lines.forEach((line, i) => {
    const [, hashes, tick = '', sign, number, separator, rest] = line.match(NUMBERED_HEADING) ?? [];
    if (!number || !rest || !(hashes ? sign || separator : sign && separator) || numbersIn(line).length >= FEWEST) return;
    const level = hashes?.length ?? 0;
    const marks: Marks = levels.get(level) ?? new Map();
    levels.set(level, marks.set(i, { first: tick + rest.replace(/\*\*$/, ''), isHeading: true, number: Number(number) }));
  });
  const ranked = [...levels.values()].map((marks) => ({ marks, papers: countPapers(lines, marks) }));
  return ranked.sort((a, b) => b.papers - a.papers || b.marks.size - a.marks.size)[0]?.marks ?? new Map();
}

function itemsOf(lines: string[], pattern: RegExp): Marks {
  const marks: Marks = new Map();
  lines.forEach((line, i) => {
    const m = line.match(pattern);
    if (m) marks.set(i, { first: `${m[1] && !line.includes(`${m[2]}.**`) ? '**' : ''}${m[3]}`, isHeading: false, number: Number(m[2]) || undefined });
  });
  return marks;
}

/** How many of them name a paper. Under a heading the next line may do that, if it isn't an item of a list itself. */
function countPapers(lines: string[], marks: Marks): number {
  return [...marks].filter(([i, { first, isHeading }]) => {
    if (looksLikePaper(first)) return true;
    const next = lines.slice(i + 1, i + 4).find((l) => l.trim());
    return next !== undefined && !marks.has(lines.indexOf(next, i + 1)) && !(isHeading && NUMBERED_ITEM.test(next)) && looksLikePaper(next);
  }).length;
}

const partName = (heading: string) => cut(bare(heading).replace(/^\d{1,2}[.):]\s+/, '').replace(/\s*\((?:papers?\s*)?#?\d+\s*(?:[–—-]|to)\s*#?\d+\)\s*:?$/i, '').replace(/:$/, ''), LONGEST_NAME);

/** The lines as blocks, one for each paper, with the parts that headings put them in */
function blocksOf(lines: string[], marks: Marks, title: string): { blocks: Block[]; parts: RoadmapPart[] } {
  const blocks: Block[] = [];
  const parts: RoadmapPart[] = [];
  let heading: { name: string; level: number; lines: string[] } | null = null;
  let part: number | undefined;
  let open: Block | null = null;
  let isAfterGap = false;
  lines.forEach((line, i) => {
    const mark = marks.get(i);
    if (mark) {
      if (heading) {
        const note = prose(heading.lines.join(' '));
        part = parts.push({ name: heading.name, ...(note && { note: cut(note, LONGEST_NOTE) }) }) - 1;
        heading = null;
      }
      open = { ...mark, lines: [], part };
      blocks.push(open);
      isAfterGap = false;
      return;
    }
    const [, hashes, words] = line.match(HEADING) ?? [];
    const words2 = words ?? (PLAIN_PART.test(line) ? line : !open?.isHeading ? line.match(BOLD_LINE)?.[1] : undefined);
    if (words2) {
      const level = hashes?.length ?? 7;
      const name = partName(words2);
      // "Phase 1" with "Attention" under it, and no papers in between
      const outer: string | false | null = heading && heading.level < level && heading.name !== title && heading.lines.length === 0 && heading.name;
      heading = name === title && !blocks.length ? null : { name: outer ? `${outer}: ${name}` : name, level, lines: [] };
      open = null;
      return;
    }
    if (!line.trim() || RULE.test(line)) {
      isAfterGap = true;
      if (RULE.test(line)) open = null;
      return;
    }
    if (open) {
      // Words at the margin after a gap belong to nobody
      if (!open.isHeading && isAfterGap && !/^\s|^[-*•>]/.test(line)) open = null;
      else open.lines.push(line);
    } else if (heading && !line.includes('|')) heading.lines.push(line.replace(/^\s*>\s?/, ''));
  });
  return { blocks, parts };
}

const COLUMN = { title: /title|paper|work|article/i, authors: /author/i, year: /year|date|published/i, venue: /venue|journal|conference/i, why: /why|reason|note|import|key|contribution|summary|about|take/i, link: /link|doi|url|arxiv|pdf/i, number: /^(?:#|no\.?|rank|nr\.?|number)$/i };

/** Rows of tables that have a column for the paper */
function rowsAsBlocks(tables: Table[], partOf: (table: Table) => string): { blocks: Block[]; parts: RoadmapPart[] } {
  const parts: RoadmapPart[] = [];
  const blocks = tables.flatMap(({ head, rows, ...table }) => {
    const at = (name: keyof typeof COLUMN) => head.findIndex((h) => COLUMN[name].test(h));
    if (at('title') < 0) return [];
    const name = partOf({ head, rows, ...table });
    const part = name ? parts.push({ name }) - 1 : undefined;
    return rows.map((cells): Block => {
      const cell = (name: keyof typeof COLUMN) => (at(name) >= 0 && at(name) !== at('title') ? (cells[at(name)] ?? '') : '');
      const lines = [cell('authors') && `Authors: ${cell('authors')}`, cell('year') && `Year: ${cell('year')}`, cell('venue') && `Venue: ${cell('venue')}`, cell('link') && `Link: ${cell('link')}`, cell('why')];
      const number = Number(bare(cell('number')).replace('#', '')) || undefined;
      const first = cells[at('title')] ?? '';
      if (!YEAR.test(first)) lines.unshift(`Title: ${first}`);
      return { first, isHeading: false, lines: lines.filter(Boolean), number, part };
    });
  });
  return { blocks: blocks.filter((b) => /\p{L}{3}/u.test(b.first)), parts };
}

/* ------------------------------------------------------------ The whole */

/** "Tier 1" of "Tier 1: The Core", which other places of the list call the part by */
const shortName = (name: string) => name.match(/^\p{L}+\s+(?:\d+|[IVX]+)\b/iu)?.[0].toLowerCase();

/** What a table of the parts says about them */
function addGoals(parts: RoadmapPart[], tables: Table[]): RoadmapPart[] {
  return parts.map((part) => {
    const short = shortName(part.name);
    for (const { head, rows } of short ? tables : []) {
      const row = rows.find((cells) => shortName(bare(cells[0] ?? '')) === short);
      const cell = (pattern: RegExp) => prose(row?.[head.findIndex((h, i) => i > 0 && pattern.test(h))] ?? '');
      const goal = cell(/competenc|unlock|goal|outcome|learn|know|master|skill|focus/i);
      const pace = cell(/pace|week|time|when|month/i);
      if (goal || pace) return { ...part, ...(goal && { goal: cut(goal, LONGEST_NOTE) }), ...(pace && { pace: cut(pace, 60) }) };
    }
    return part;
  });
}

/** Lines such as "Sprint A (8 papers): #1 → #2 → #21", which are ways through the list */
function pathsIn(lines: string[], isIn: (number: number) => boolean): RoadmapPath[] {
  return lines.flatMap((line, i) => {
    const numbers = [...new Set(numbersIn(line).filter(isIn))];
    if (numbers.length < FEWEST || line.includes('|')) return [];
    const own = line.slice(0, line.indexOf('#'));
    const words = bare((/\p{L}/u.test(own) ? own : (lines.slice(0, i).filter((l) => l.trim()).at(-1) ?? '')).replace(BULLET, ''));
    const name = words.replace(/\s*\(\d+\s+papers?\)/i, '').replace(/[\s:`]+$/, '');
    return name ? [{ name: cut(name, LONGEST_NAME), numbers }] : [];
  });
}

/** Reads a list. One without papers in it has none in the answer. */
export function readList(text: string): ReadingList {
  const whole = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  // Blocks of code are for copying, unless the list itself was put into one
  let isCode = false;
  const outside = whole.map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) isCode = !isCode;
    else if (!isCode) return line;
    return '';
  });
  const list = readLines(outside);
  if (list.papers.length) return list;
  return readLines(whole.map((line) => (/^\s*(?:```|~~~)/.test(line) ? '' : line)));
}

function readLines(lines: string[]): ReadingList {
  const tables = tablesIn(lines);
  const inTable = (i: number) => tables.some((t) => i >= t.from && i <= t.to);
  const free = lines.map((line, i) => (inTable(i) ? '' : line));
  const headings = headingsOf(free);
  const items = itemsOf(free, NUMBERED_ITEM);
  const [asHeadings, asItems] = [headings, items].map((marks) => countPapers(free, marks));
  const numbered = asHeadings >= asItems && headings.size ? headings : items;
  const inRows = rowsAsBlocks(tables, () => '').blocks.length;

  let marks: Marks = numbered;
  if (numbered.size < FEWEST || inRows > numbered.size * 2) {
    const bullets = itemsOf(free, /^(\s)?([-*•])\s+(.*)$/);
    marks = inRows > numbered.size ? new Map() : bullets.size > numbered.size ? bullets : numbered;
    // One paper to a line
    if (!inRows && !marks.size) marks = new Map(free.flatMap((line, i) => (line.trim() && !HEADING.test(line) && looksLikePaper(line) ? [[i, { first: line.trim(), isHeading: false }]] : [])));
  }

  const start = marks.size ? Math.min(...marks.keys()) : (tables.find((t) => t.head.some((h) => COLUMN.title.test(h)))?.from ?? lines.length);
  const ahead = lines.slice(0, start);
  const headed = ahead.flatMap((l) => l.match(HEADING)?.slice(1, 3) as [string, string] | undefined ?? []).filter((_, i) => i % 2);
  const levels = ahead.flatMap((l) => l.match(HEADING)?.[1].length ?? []);
  const opening = ahead.find((l) => l.trim()) ?? '';
  const isTitled = headed.length > 1 || levels[0] === 1 || (headed.length === 1 && !free.slice(start).some((l, i) => HEADING.test(l) && !marks.has(start + i)));
  const said = isTitled ? headed[0] : headed.length || PLAIN_PART.test(opening) || opening.length > LONGEST_NAME || /[.:]\s*$/.test(opening) ? '' : opening;
  const name = said ? partName(said) : '';

  const headingAbove = ({ from }: Table) => {
    const above = lines.slice(0, from).flatMap((l) => l.match(HEADING)?.[2] ?? (PLAIN_PART.test(l) ? l : [])).at(-1);
    return above && partName(above) !== name ? partName(above) : '';
  };
  const { blocks, parts } = marks.size ? blocksOf(free, marks, name) : rowsAsBlocks(tables, headingAbove);
  const numbers = new Map<number, number>();
  const papers: ListedPaper[] = [];
  for (const block of blocks.slice(0, MOST_STEPS)) {
    const paper = readBlock(block, papers.length + 1);
    if (!paper) continue;
    papers.push(paper);
    if (block.number && !numbers.has(block.number)) numbers.set(block.number, paper.number);
  }
  // What the list says before its first heading, rule or table
  const from = ahead.findIndex((l) => l.trim() && partName(l.replace(/^#+\s*/, '')) === name) + 1;
  const end = ahead.findIndex((l, i) => i >= from && (HEADING.test(l) || PLAIN_PART.test(l) || RULE.test(l) || l.includes('|')));
  const about = ahead
    .slice(from, end < 0 ? undefined : end)
    .map((l) => l.replace(/^\s*>\s?/, '').trim())
    .filter((l) => !/^\[!\w+\]$|^(?:tip|note|important)$/i.test(l))
    .join('\n');
  const paragraphs = about.split(/\n{2,}/).map((p) => prose(p.replace(/\n/g, ' '))).filter(Boolean);
  // An empty part is a heading without papers of its own
  return {
    name,
    ...(paragraphs.length && { about: cut(paragraphs.join('\n\n'), LONGEST_WHY) }),
    parts: addGoals(parts, tables),
    paths: pathsIn(free, (n) => numbers.has(n)).map((p) => ({ ...p, numbers: p.numbers.map((n) => numbers.get(n)!) })),
    papers,
  };
}
