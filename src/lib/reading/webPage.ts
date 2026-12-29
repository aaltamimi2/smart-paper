import { cleanTex, texOf } from './arxivHtml.ts';
import { readNames } from './authors.ts';
import type { ReadingBlock, ReadingDocument } from './blocks.ts';
import type { CellRun, WordTable } from './docx.ts';
import { attr, ELEMENT, find, has, isInvisible, isMath, kids, tag, TEXT } from './dom.ts';
import { mathmlToTex } from './mathmlToTex.ts';

/**
 * Reads an article on the web, after Readability has taken it out of its page: its headings, paragraphs, lists,
 * formulas, pictures and tables. Like the reader of arXiv's pages it uses only childNodes, tagName and getAttribute,
 * and nothing from the page is ever inserted into the app's own document.
 */

/** Marks around TeX in running text, which stand for no letter in any language */
const [INLINE, DISPLAY, END] = ['\ue000', '\ue001', '\ue002'];
/** Where a page has a free line and no new paragraph */
export const PARAGRAPH_ENDS = '\ue003';
const MARKED = /([\ue000\ue001])([^\ue002]*)\ue002/g;

export const markTex = (tex: string, isDisplay: boolean): string => (tex.trim() ? `${isDisplay ? DISPLAY : INLINE}${tex.trim()}${END}` : '');

/** What a formula of the page says in TeX, marked for the running text */
export function markMath(math: Node, isDisplay: boolean): string {
  const written = texOf(math) || cleanTex(sourceOf(math)) || mathmlToTex(math);
  // Wikipedia puts all of it in one group
  const tex = written.replace(/^\{\s*(?:\\displaystyle|\\textstyle)?\s*([\s\S]*)\}$/, (all, inner: string) => (isBalanced(inner) ? inner : all));
  return markTex(tex, isDisplay);
}

/** The TeX that Wikipedia keeps beside its MathML, as {"body": {"extsrc": "f(x)"}} */
function sourceOf(math: Node): string {
  try {
    const { body } = JSON.parse(attr(math, 'data-mw') || '{}') as { body?: { extsrc?: unknown } };
    return typeof body?.extsrc === 'string' ? body.extsrc : '';
  } catch {
    return '';
  }
}

function isBalanced(tex: string): boolean {
  let depth = 0;
  for (const c of tex.replace(/\\[{}\\]/g, '')) {
    if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

/** Between single dollars only what can't be a price */
const DOLLARS = /\$(?![\s\d.,]+(?:\s|$))([^$\n]{1,300}?)\$(?!\d)/g;
const LOOKS_LIKE_TEX = /[\\^_={}]|^\s*[a-zA-Z]\s*$/;

/** Finds TeX that a script of the page would have set, as in "\(x\)" and "$$x$$". Single dollars only where one is there. */
export function markTypedTex(text: string, hasTexScript: boolean): string {
  const marked = text
    .replace(/\$\$([\s\S]{1,2000}?)\$\$/g, (_, tex: string) => markTex(tex, true))
    .replace(/\\\[([\s\S]{1,2000}?)\\\]/g, (_, tex: string) => markTex(tex, true))
    .replace(/\\\(([\s\S]{1,1000}?)\\\)/g, (_, tex: string) => markTex(tex, false));
  return hasTexScript ? marked.replace(DOLLARS, (all, tex: string) => (LOOKS_LIKE_TEX.test(tex) ? markTex(tex, false) : all)) : marked;
}

export interface WebImage {
  url: string;
  /** What the page says is on it, for those who can't see it */
  alt: string;
}
export type WebPicture = { kind: 'images'; images: WebImage[] } | { kind: 'table'; table: WordTable };

export interface WebArticle {
  title: string;
  authors: string;
  /** The page has a script that sets TeX */
  hasTexScript: boolean;
  /** Entries of a reference list that was found apart from the article */
  references: string[];
}

const SKIPPED = new Set(['nav', 'form', 'button', 'input', 'select', 'textarea', 'iframe', 'object', 'embed', 'video', 'audio', 'canvas', 'svg', 'dialog', 'menu', 'hr']);
const BLOCKS = new Set([
  ...['p', 'div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'blockquote', 'details', 'summary', 'address', 'center', 'fieldset'],
  ...['ul', 'ol', 'dl', 'li', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'figure', 'figcaption', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'caption', 'img', 'picture'],
  ...['math-display'],
]);
const isBlock = (n: Node) => BLOCKS.has(tag(n));
const hasBlocks = (n: Node): boolean => kids(n).some((k) => k.nodeType === ELEMENT && !isInvisible(k) && !SKIPPED.has(tag(k)) && (isBlock(k) || hasBlocks(k)));

const BACK_MATTER = /^(?:\d+\.?\s+)?(?:references?|bibliography|works cited|literature cited|citations?|sources|further reading|external links|see also|notes and references)\s*:?$/i;
const REFERENCES = /^(?:\d+\.?\s+)?(?:references?|bibliography|works cited|literature cited|notes and references)\s*:?$/i;
const CAPTION = /^\s*(Figure|Fig\.?|Table|Tab\.?|Algorithm|Listing|Scheme|Chart|Box|Diagram|Exhibit)\s*~?\s*((?:[A-Z]\.?)?\d+(?:[.-]\d+)*[a-z]?)(?=[\s.:|–—-]|$)/i;
/** Pictures that belong to the site and not to the article */
const DECORATION = /(?:^|[/_.-])(?:logo|icon|avatar|sprite|spacer|pixel|badge|button|emoji|gravatar|share|tracking|blank|1x1)s?(?=[/_.@-]|\d*x|$)/i;
const SMALL = 90;
const CODE = /[{};]\s*$|^\s*(?:def|function|import|const|let|var|class|return|if|for|while|#include|\$|>>>)\b|=>|==|\w\(\w*\)/m;
const MOST_COLUMNS = 14;
const MOST_ROWS = 250;

const tidy = (s: string): string =>
  s
    // A raised number belongs to the number before it: 10 and a raised -5
    .replace(/(\d+(?:\.\d+)?)\u0002([^\u0003]*)\u0003/g, (_, base, exp) => `$${base}^{${exp}}$`)
    .replace(/\u0002([^\u0003]*)\u0003/g, (_, exp) => `$^{${exp}}$`)
    .replace(MARKED, (_, _kind, tex) => `$${tex}$`)
    .replace(/[\s\ue003]+/g, ' ')
    .replace(/ ([,.;:!?])(?=\s|$)/g, '$1')
    .trim();

/** The largest picture that is not wider than needed, from "a.jpg 400w, b.jpg 800w" */
const WIDEST = 1600;
function bestOf(srcset: string): string | undefined {
  const listed = [...srcset.matchAll(/(\S+)\s+([\d.]+)([wx])\s*(?:,|$)/g)].map(([, url, size, unit]) => ({ url, width: Number(size) * (unit === 'x' ? 800 : 1) }));
  listed.sort((a, b) => a.width - b.width);
  return (listed.filter((s) => s.width <= WIDEST).pop() ?? listed[0])?.url;
}

class ArticleReader {
  blocks: ReadingBlock[] = [];
  pictures = new Map<ReadingBlock, WebPicture>();
  references: string[] = [];
  private buffer = '';
  private prefix = '';
  private isBack = false;
  /** Under a heading such as "References", where lists are entries */
  private isListing = false;
  private hasTexScript: boolean;

  constructor(hasTexScript: boolean) {
    this.hasTexScript = hasTexScript;
  }

  /** The words of running text. Dollar signs in it are no TeX, and look the same in another form. */
  inline(n: Node): string {
    if (n.nodeType === TEXT) return markTypedTex(n.textContent ?? '', this.hasTexScript).replace(/[\u200b\u2060-\u2064\u00ad\ufeff]/g, '').replace(/\n/g, ' ').replace(/\$/g, '＄');
    if (n.nodeType !== ELEMENT || isInvisible(n) || SKIPPED.has(tag(n)) || attr(n, 'aria-hidden') === 'true') return '';
    if (isMath(n)) return markMath(n, attr(n, 'display') === 'block');
    const name = tag(n);
    if (name === 'br') return '\n';
    if (name === 'img') return '';
    const inner = kids(n).map((k) => this.inline(k)).join('');
    const bare = inner.trim();
    if (name === 'sup' && bare) {
      // The mark of a note leads down the page. "[12]" is a source, and stays as papers print it.
      const isMark = find(n, (k) => tag(k) === 'a' && attr(k, 'href').includes('#')).length > 0;
      if (/^\[[^\]]{1,12}\]$/.test(bare)) return bare;
      if (isMark || /^[*†‡§¶↑^]+$/.test(bare)) return '';
      if (/^[-−–+]?[\d.,]+$/.test(bare)) return `\u0002${bare.replace(/[−–]/, '-')}\u0003`;
    }
    if (name === 'sub' && /^\d+$/.test(bare)) return bare.replace(/\d/g, (d) => String.fromCharCode(0x2080 + Number(d)));
    return inner;
  }

  /** Closes the text gathered so far. A displayed formula in it stands by itself. */
  flush(): void {
    const text = this.buffer;
    this.buffer = '';
    let from = 0;
    const say = (piece: string) => {
      // Old pages have two line breaks between paragraphs
      for (const paragraph of piece.split(/\n[^\S\n]*\n|\ue003/)) {
        const words = tidy(paragraph);
        if (!/[\p{L}\d$]/u.test(words)) continue;
        // A formula on a line of its own is displayed, whatever the page calls it, and its number can stand beside it
        const alone = words.match(/^\$([^$]{4,})\$\s*[.,;]?$/)?.[1];
        const last = this.blocks[this.blocks.length - 1];
        const number = words.match(/^\(\s*((?:Eq\.?\s*)?[\w.]{1,8})\s*\)$/i)?.[1];
        if (alone) this.push({ kind: 'equation', page: 1, text: '', tex: alone });
        if (number && last?.kind === 'equation' && !last.label) last.label = `Equation (${number.replace(/^Eq\.?\s*/i, '')})`;
        if (alone || (number && last?.kind === 'equation')) continue;
        this.push({ kind: 'prose', page: 1, text: this.prefix + words });
        this.prefix = '';
      }
    };
    for (const m of text.matchAll(MARKED)) {
      if (m[1] !== DISPLAY) continue;
      say(text.slice(from, m.index));
      from = m.index + m[0].length;
      this.push({ kind: 'equation', page: 1, text: '', tex: m[2] });
    }
    say(text.slice(from));
  }

  private push(block: ReadingBlock): void {
    if (this.isListing && block.kind === 'prose') this.references.push(block.text.replace(/^•\s*/, ''));
    else this.blocks.push(this.isBack ? { ...block, isBackMatter: true } : block);
  }

  private wordsOf = (n: Node) => tidy(this.inline(n));

  read(n: Node): void {
    for (const k of kids(n)) this.visit(k);
    this.flush();
  }

  private visit(n: Node): void {
    if (n.nodeType === TEXT) {
      this.buffer += this.inline(n);
      return;
    }
    if (n.nodeType !== ELEMENT || isInvisible(n) || SKIPPED.has(tag(n))) return;
    const name = tag(n);
    if (/^h[1-6]$/.test(name)) return this.heading(n, Number(name[1]));
    if (name === 'figure') return this.figure(n);
    if (name === 'img') return this.image(n);
    if (name === 'table') return this.table(n);
    if (name === 'pre') return this.preformatted(n);
    if (name === 'ul' || name === 'ol') return this.list(n, name === 'ol');
    if (isBlock(n)) {
      this.flush();
      this.read(n);
    } else if (hasBlocks(n)) kids(n).forEach((k) => this.visit(k));
    else this.buffer += this.inline(n);
  }

  private heading(n: Node, level: number): void {
    this.flush();
    this.prefix = '';
    const text = this.wordsOf(n).replace(/\s*(?:¶|#|\[edit\])$/, '');
    if (!text) return;
    this.isBack = BACK_MATTER.test(text);
    this.isListing = REFERENCES.test(text);
    // The entries come after the text of the paper, under a heading that the app gives them
    if (!this.isListing) this.blocks.push({ kind: 'heading', page: 1, text, level, ...(this.isBack ? { isBackMatter: true } : {}) });
  }

  private list(n: Node, isNumbered: boolean): void {
    this.flush();
    let number = Number(attr(n, 'start')) || 1;
    for (const item of kids(n)) {
      if (tag(item) !== 'li') {
        this.visit(item);
        continue;
      }
      this.prefix = isNumbered ? `${number++}. ` : '• ';
      this.read(item);
      this.prefix = '';
    }
  }

  private preformatted(n: Node): void {
    this.flush();
    const text = n.textContent ?? '';
    // Code can't be listened to. Poems and letters are set like this too.
    if (find(n, (k) => tag(k) === 'code').length || CODE.test(text)) return;
    for (const verse of text.split(/\n\s*\n/)) {
      this.buffer = markTypedTex(verse, this.hasTexScript).replace(/\n/g, ' ').replace(/\$/g, '＄');
      this.flush();
    }
  }

  private imagesIn(n: Node): WebImage[] {
    const all = tag(n) === 'img' ? [n] : find(n, (k) => tag(k) === 'img');
    return all.flatMap((img) => {
      const around = img.parentNode && tag(img.parentNode) === 'picture' ? kids(img.parentNode).filter((k) => tag(k) === 'source') : [];
      const sources = around.filter((s) => !/avif/.test(attr(s, 'type')));
      const url = bestOf(attr(img, 'srcset')) ?? (attr(img, 'src') || sources.map((s) => bestOf(attr(s, 'srcset')) ?? attr(s, 'srcset').split(/[\s,]/)[0]).find(Boolean)) ?? '';
      const [width, height] = ['width', 'height'].map((side) => Number(attr(img, side)) || Infinity);
      if (!/^https?:/i.test(url) || width < SMALL || height < SMALL / 2 || DECORATION.test(url.replace(/^https?:\/\/[^/]+/, ''))) return [];
      return [{ url, alt: attr(img, 'alt').replace(/\s+/g, ' ').trim() }];
    });
  }

  private addPicture(images: WebImage[], caption: string): void {
    if (!images.length) return;
    const m = caption.match(CAPTION);
    const kind = m && /^tab/i.test(m[1]) ? 'table' : 'figure';
    const word = m && (/^fig/i.test(m[1]) ? 'Figure' : /^tab/i.test(m[1]) ? 'Table' : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase());
    // Files are often named in the place of what is on the picture
    const alt = images.map((i) => i.alt).find((a) => /\s/.test(a) && !/\.\w{3,4}$/.test(a)) ?? '';
    const block: ReadingBlock = { kind, page: 1, text: caption || alt.replace(/\$/g, '＄'), box: [0, 0, 1, 1], ...(m ? { label: `${word} ${m[2]}` } : {}) };
    this.push(block);
    this.pictures.set(this.blocks[this.blocks.length - 1], { kind: 'images', images });
  }

  private image(n: Node): void {
    const images = this.imagesIn(n);
    // A small one stands in the line
    if (!images.length) return;
    this.flush();
    this.addPicture(images, '');
  }

  private figure(n: Node): void {
    this.flush();
    const captions = find(n, (k) => tag(k) === 'figcaption');
    const caption = captions.map(this.wordsOf).filter(Boolean).join(' ');
    const images = this.imagesIn(n);
    const [table] = find(n, (k) => tag(k) === 'table');
    if (table && !images.length) return this.table(table, caption);
    if (images.length) return this.addPicture(images, caption);
    // Quotes, code and films are figures too
    for (const k of kids(n)) if (!captions.includes(k)) this.visit(k);
    this.flush();
  }

  private table(n: Node, given = ''): void {
    this.flush();
    const grid = gridOf(n, (cell) => this.runsOf(cell));
    const caption = given || find(n, (k) => tag(k) === 'caption').map(this.wordsOf)[0] || '';
    if (!grid) {
      // Old pages are laid out with tables
      find(n, (k) => tag(k) === 'td' || tag(k) === 'th').forEach((cell) => {
        this.read(cell);
      });
      return;
    }
    if (this.isBack) return;
    const m = caption.match(CAPTION);
    const block: ReadingBlock = { kind: 'table', page: 1, text: caption, box: [0, 0, 1, 1], ...(m ? { label: `Table ${m[2]}` } : {}) };
    this.blocks.push(block);
    this.pictures.set(block, { kind: 'table', table: grid });
  }

  private runsOf(cell: Node): CellRun[][] {
    const text = this.wordsOf(cell).replace(/\$\^\{([^}]*)\}\$/g, '^$1').replace(/＄/g, '$');
    return text ? [[{ text, ...(tag(cell) === 'th' ? { bold: true } : {}) }]] : [];
  }
}

/** The rows and columns of a table that holds data, or null for one that only lays out the page */
function gridOf(table: Node, runsOf: (cell: Node) => CellRun[][]): WordTable | null {
  if (/^(?:presentation|none)$/.test(attr(table, 'role')) || find(table, (k) => tag(k) === 'table').length) return null;
  const rows = find(table, (k) => tag(k) === 'tr');
  const cellsIn = (row: Node) => kids(row).filter((k) => tag(k) === 'td' || tag(k) === 'th');
  const grid: WordTable = { columns: 0, rows: [] };
  /** For each column, until which row a cell from above reaches */
  const taken: number[] = [];
  const spanOf = (cell: Node, name: string, most: number) => Math.min(most, Math.max(1, Number(attr(cell, name)) || 1));
  rows.slice(0, MOST_ROWS).forEach((row, r) => {
    let column = 0;
    const cells = cellsIn(row);
    const placed = cells.map((cell) => {
      while (taken[column] > r) column++;
      const colSpan = spanOf(cell, 'colspan', MOST_COLUMNS);
      const rowSpan = spanOf(cell, 'rowspan', rows.length - r);
      for (let c = column; c < column + colSpan; c++) taken[c] = r + rowSpan;
      const at = column;
      column += colSpan;
      return { column: at, cell: { lines: runsOf(cell), colSpan, rowSpan, align: 'left' as const } };
    });
    grid.columns = Math.max(grid.columns, column);
    const isHead = tag(row.parentNode as Node) === 'thead' || (cells.length > 1 && cells.every((c) => tag(c) === 'th'));
    grid.rows.push({ cells: placed, isHeader: isHead });
  });
  const filled = grid.rows.flatMap((row) => row.cells).filter((c) => c.cell.lines.length);
  const isProse = filled.some((c) => c.cell.lines.flat().reduce((n, run) => n + run.text.length, 0) > 600);
  if (grid.columns < 2 || grid.columns > MOST_COLUMNS || grid.rows.length < 2 || filled.length < 4 || isProse) return null;
  // The drawing repeats what is above the first row that is none, so headings further down are plain rows
  const firstPlain = grid.rows.findIndex((row) => !row.isHeader);
  if (firstPlain < 0) return null;
  grid.rows.forEach((row, r) => (row.isHeader &&= r < firstPlain));
  if (!grid.rows[0].isHeader && !find(table, (k) => tag(k) === 'th').length) grid.rows[0].isHeader = true;
  return grid;
}

/** "By Ann Lee and Bo Wu | March 3, 2020" names two people */
export function authorsIn(byline: string): string {
  const names = byline
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:written |posted |published |story |words )?by:?\s+/i, '')
    .split(/\s*[|•·]\s*|\s+[–—]\s+|\s+(?=(?:published|updated|posted|on)\b)|,?\s+(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d)|\s*\d{4}/i)[0]
    .trim();
  return /\p{L}{2}/u.test(names) && !/https?:|@/.test(names) && names.length < 400 ? readNames(names).names.join(', ') : '';
}

export function readArticle(content: Node, { title, authors, hasTexScript, references }: WebArticle): { doc: ReadingDocument; pictures: Map<ReadingBlock, WebPicture> } {
  const reader = new ArticleReader(hasTexScript);
  reader.read(content);
  // The first heading is of the highest level that the article has
  const top = Math.min(...reader.blocks.flatMap((b) => (b.kind === 'heading' ? [b.level ?? 1] : [])));
  for (const b of reader.blocks) if (b.kind === 'heading') b.level = Math.min(5, (b.level ?? 1) - top + 1);
  // A heading with nothing under it was of a part that is left out
  const blocks = reader.blocks.filter((b, i) => b.kind !== 'heading' || (reader.blocks[i + 1] && (reader.blocks[i + 1].kind !== 'heading' || (reader.blocks[i + 1].level ?? 1) > (b.level ?? 1))));
  const plainTitle = title.replace(/\s+/g, ' ').trim();
  if (blocks[0]?.kind === 'heading' && blocks[0].text.toLowerCase() === plainTitle.toLowerCase()) blocks.shift();
  return {
    doc: { title: plainTitle, authors, blocks, references: references.length ? references : reader.references, audit: { unaccounted: 0 } },
    pictures: reader.pictures,
  };
}

/** Whether a node is one of Wikipedia's lists of sources, whose entries the text names by "[12]" */
export const isSourceList = (n: Node): boolean => tag(n) === 'ol' && has(n, 'references');

const HEADING = /^(?:(?:chapter|book|part|act|scene|letter|canto|section|meditation)\b.{0,60}|[IVXLC]+\.?(?:\s.{0,60})?|\p{Lu}[\p{Lu}\s\d'’.,:—–-]{3,70})$/iu;

/** Project Gutenberg puts its licence before and after a book, and says what it is */
const GUTENBERG = /\*\*\*\s*START OF TH[^\n]*\*\*\*([\s\S]*?)(?:\*\*\*\s*END OF TH|$)/;
const lineAfter = (text: string, name: string) => text.slice(0, 5000).match(new RegExp(`^${name}:\\s*(.+(?:\\n {2,}.+)*)`, 'm'))?.[1].replace(/\s+/g, ' ').trim() ?? '';

/** Reads a plain text, whose paragraphs have a free line between them */
export function readPlainText(whole: string, name: string): ReadingDocument {
  const book = whole.replace(/\r\n?/g, '\n').match(GUTENBERG)?.[1];
  const [bookTitle, authors] = book ? ['Title', 'Author'].map((field) => lineAfter(whole.replace(/\r\n?/g, '\n'), field)) : ['', ''];
  const text = book ?? whole;
  const parts = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const [first = ''] = parts;
  const hasTitle = !bookTitle && first.length < 160 && !/[.!?]$/.test(first);
  const blocks = parts.slice(hasTitle ? 1 : 0).flatMap((part): ReadingBlock[] => {
    if (!/[\p{L}\d]/u.test(part)) return [];
    const isHeading = part.length < 80 && !/[.!?,;:]$/.test(part.replace(/^[IVXLC]+\.$/, 'I')) && HEADING.test(part) && (/^(?:chapter|book|part|act|scene|letter|canto|section|meditation|[IVXLC]+\b)/i.test(part) || part === part.toUpperCase());
    return [{ kind: isHeading ? 'heading' : 'prose', page: 1, text: part.replace(/\$/g, '＄'), ...(isHeading ? { level: 1 } : {}) }];
  });
  return { title: bookTitle || (hasTitle ? first.replace(/^#+\s*/, '') : name.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ')), authors, blocks, references: [], audit: { unaccounted: 0 } };
}
