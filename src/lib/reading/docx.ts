import { readNames } from './authors.ts';
import { countWords, FLOATS, READ, type ReadingBlock, type ReadingDocument, type TableCells } from './blocks.ts';
import { child, kids, ommlToTex, tag } from './ommlToTex.ts';
import { readSymbolFont } from './symbolFont.ts';
import type { ZipFiles } from './zip.ts';

/**
 * Reads a Word document (.docx).
 *
 * The body is walked once, in order. Paragraphs become headings, prose, captions or list items;
 * equations keep their exact form; pictures and tables are handed back separately, because
 * drawing them needs a browser. The walk uses only childNodes, parentNode, nodeName,
 * nodeType, getAttribute and textContent. Every piece of text gets a role, and what no rule claimed is counted in the audit.
 */

/** Part of a table cell with one look */
export interface CellRun {
  text: string;
  bold?: boolean;
  script?: 'sup' | 'sub';
}

export interface TableCell {
  /** One entry per paragraph */
  lines: CellRun[][];
  colSpan: number;
  rowSpan: number;
  align: 'left' | 'center' | 'right';
}

export interface WordTable {
  columns: number;
  /** Cells by the grid column they start in */
  rows: { cells: { column: number; cell: TableCell }[]; isHeader: boolean }[];
}

/** The text of some rows of a table. Their places are given as parts of the picture's height. */
export function cellsOfWordTable(table: WordTable, rows: number[], bands: [number, number][]): TableCells | null {
  const all = table.rows.map(() => Array<string>(table.columns).fill(''));
  table.rows.forEach((row, r) => {
    for (const { column, cell } of row.cells) {
      const text = cell.lines.map((line) => line.map((run) => (run.script && run.text.trim() ? `$${run.script === 'sup' ? '^' : '_'}{${run.text.trim()}}$` : run.text)).join('')).join(' ').replace(/\s+/g, ' ').trim();
      // A cell across the whole table names the rows below it
      const wide = cell.colSpan >= table.columns ? 1 : cell.colSpan;
      for (let k = r; k < Math.min(all.length, r + cell.rowSpan); k++) for (let c = column; c < Math.min(table.columns, column + wide); c++) all[k][c] = text;
    }
  });
  if (!rows.some((r) => all[r].some(Boolean))) return null;
  const marked = rows.filter((r) => table.rows[r].isHeader).length;
  const head = Math.max(1, Math.min(marked, rows.length - 1));
  // Several lines of headings become one, as in tables from PDFs
  const top = all[0].map((_, c) => [...new Set(rows.slice(0, head).map((r) => all[r][c]))].filter(Boolean).join(' '));
  return {
    rows: [top, ...rows.slice(head).map((r) => all[r])],
    headers: [0],
    pageBands: [[bands[0][0], bands[head - 1][1]], ...bands.slice(head)],
  };
}

export interface WordImage {
  /** The file inside the Word document, or null when the picture is not stored in it */
  file: string | null;
  /** Size on the page, in any unit */
  width: number;
  height: number;
  /** Parts cut off at each side, as fractions: left, top, right, bottom */
  crop?: [number, number, number, number];
  /** What to say in its place when it can't be shown */
  what: string;
}

type WordPicture = { kind: 'images'; rows: WordImage[][] } | { kind: 'table'; table: WordTable };

export interface WordReading {
  doc: ReadingDocument;
  pictures: Map<ReadingBlock, WordPicture>;
}

export interface WordParts {
  document: Node;
  styles: Node | null;
  numbering: Node | null;
  footnotes: Node | null;
  endnotes: Node | null;
  relationships: Node | null;
  core: Node | null;
}

/** Unpacks the parts of a Word file that matter. Null when the archive is not a Word document. */
export async function openWordParts(zip: ZipFiles, parse: (xml: string) => Node): Promise<WordParts | null> {
  const part = async (name: string) => {
    const bytes = await zip.read(name);
    return bytes ? parse(new TextDecoder().decode(bytes)) : null;
  };
  const document = await part('word/document.xml');
  if (!document) return null;
  const [styles, numbering, footnotes, endnotes, relationships, core] = await Promise.all(
    ['word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/endnotes.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml'].map(part),
  );
  return { document, styles, numbering, footnotes, endnotes, relationships, core };
}

const at = (n: Node | undefined | null, ...path: string[]) => path.reduce<Element | undefined>((e, name) => child(e, name), n as Element | undefined);
const val = (n: Node | undefined | null, name: string) => child(n, name)?.getAttribute('w:val') ?? null;
const isOn = (n: Node | undefined | null, name: string): boolean | undefined => {
  const el = child(n, name);
  return el ? !/^(?:0|false|off|none)$/.test(el.getAttribute('w:val') ?? '') : undefined;
};
const whole = (s: string | null | undefined) => (s && /^-?\d+$/.test(s) ? Number(s) : undefined);

function find(n: Node | undefined | null, names: string[], out: Element[] = []): Element[] {
  for (const k of kids(n)) {
    if (names.includes(tag(k))) out.push(k);
    else find(k, names, out);
  }
  return out;
}

interface Look {
  bold?: boolean;
  /** Half points */
  size?: number;
  hidden?: boolean;
  symbolFont?: boolean;
}

interface Style extends Look {
  name: string;
  basedOn: string | null;
  outline?: number;
  numId?: string;
  level?: number;
}

const lookOf = (rPr: Element | undefined): Look => {
  const look: Look = {};
  const bold = isOn(rPr, 'b');
  const size = whole(val(rPr, 'sz'));
  const hidden = isOn(rPr, 'vanish');
  const font = child(rPr, 'rFonts')?.getAttribute('w:ascii');
  if (bold !== undefined) look.bold = bold;
  if (size !== undefined) look.size = size;
  if (hidden !== undefined) look.hidden = hidden;
  if (font) look.symbolFont = font === 'Symbol';
  return look;
};

class Styles {
  private all = new Map<string, Style>();
  private normal = '';
  private defaults: Look = {};

  constructor(xml: Node | null) {
    const root = child(xml, 'styles') ?? xml;
    this.defaults = lookOf(at(root, 'docDefaults', 'rPrDefault', 'rPr'));
    for (const s of kids(root)) {
      if (tag(s) !== 'style') continue;
      const id = s.getAttribute('w:styleId') ?? '';
      const pPr = child(s, 'pPr');
      const numPr = child(pPr, 'numPr');
      this.all.set(id, {
        name: (val(s, 'name') ?? id).toLowerCase(),
        basedOn: val(s, 'basedOn'),
        outline: whole(val(pPr, 'outlineLvl')),
        numId: val(numPr, 'numId') ?? undefined,
        level: whole(val(numPr, 'ilvl')),
        ...lookOf(child(s, 'rPr')),
      });
      if (s.getAttribute('w:type') === 'paragraph' && /^(?:1|true)$/.test(s.getAttribute('w:default') ?? '')) this.normal = id;
    }
  }

  /** A setting of the style, or else of the styles it builds on */
  get<K extends keyof Style>(id: string | null, key: K): Style[K] | undefined {
    const seen = new Set<string>();
    for (let s = id ?? this.normal; s && !seen.has(s); s = this.all.get(s)?.basedOn ?? '') {
      seen.add(s);
      const value = this.all.get(s)?.[key];
      if (value !== undefined) return value;
    }
    return undefined;
  }

  name(id: string | null): string {
    return (id && (this.all.get(id)?.name ?? id.toLowerCase())) || '';
  }

  look<K extends keyof Look>(key: K, run: Look, runStyle: string | null, paragraphStyle: string | null): Look[K] | undefined {
    return run[key] ?? (runStyle ? (this.get(runStyle, key) as Look[K]) : undefined) ?? (this.get(paragraphStyle, key) as Look[K]) ?? this.defaults[key];
  }

  /** 1 for a top-level heading, or undefined */
  headingLevel(id: string | null): number | undefined {
    const seen = new Set<string>();
    for (let s = id ?? ''; s && !seen.has(s); s = this.all.get(s)?.basedOn ?? '') {
      seen.add(s);
      const style = this.all.get(s);
      if (style?.outline !== undefined) return style.outline < 9 ? style.outline + 1 : undefined;
      const named = this.name(s).match(/^heading\s*([1-9])/);
      if (named) return Number(named[1]);
    }
    return undefined;
  }
}

const ROMANS: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

function numeral(n: number, format: string): string {
  if (/Roman/.test(format)) {
    let out = '';
    for (const [value, letters] of ROMANS) for (; n >= value; n -= value) out += letters;
    return format === 'upperRoman' ? out.toUpperCase() : out;
  }
  if (/Letter/.test(format)) {
    const out = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
    return format === 'upperLetter' ? out.toUpperCase() : out;
  }
  return format === 'decimalZero' ? String(n).padStart(2, '0') : String(n);
}

interface ListLevel {
  format: string;
  text: string;
  start: number;
}

/** Works out the numbers that Word shows in front of paragraphs but doesn't store as text */
class Lists {
  private levels = new Map<string, Map<number, ListLevel>>();
  private listOf = new Map<string, string>();
  private counts = new Map<string, number[]>();
  private restarts = new Map<string, Map<number, number>>();
  private used = new Set<string>();

  constructor(xml: Node | null) {
    const root = child(xml, 'numbering') ?? xml;
    const level = (l: Element): [number, ListLevel] => [
      whole(l.getAttribute('w:ilvl')) ?? 0,
      { format: val(l, 'numFmt') ?? 'decimal', text: val(l, 'lvlText') ?? '', start: whole(val(l, 'start')) ?? 1 },
    ];
    for (const n of kids(root)) {
      if (tag(n) === 'abstractNum') this.levels.set(n.getAttribute('w:abstractNumId') ?? '', new Map(kids(n).filter((k) => tag(k) === 'lvl').map(level)));
      if (tag(n) !== 'num') continue;
      const id = n.getAttribute('w:numId') ?? '';
      this.listOf.set(id, val(n, 'abstractNumId') ?? '');
      const restarts = new Map<number, number>();
      for (const o of kids(n)) {
        const start = whole(val(o, 'startOverride'));
        if (tag(o) === 'lvlOverride' && start !== undefined) restarts.set(whole(o.getAttribute('w:ilvl')) ?? 0, start);
      }
      this.restarts.set(id, restarts);
    }
  }

  /** "2.1", "(a)" or "•" for the next paragraph of this list */
  next(numId: string, depth: number): string {
    const list = this.listOf.get(numId);
    const levels = list === undefined ? undefined : this.levels.get(list);
    const level = levels?.get(depth);
    if (!levels || !level || list === undefined) return '';
    const counts = this.counts.get(list) ?? [];
    this.counts.set(list, counts);
    if (!this.used.has(numId)) {
      this.used.add(numId);
      for (const [d, start] of this.restarts.get(numId) ?? []) counts[d] = start - 1;
    }
    for (let d = 0; d < depth; d++) counts[d] ??= levels.get(d)?.start ?? 1;
    counts[depth] = (counts[depth] ?? level.start - 1) + 1;
    counts.length = depth + 1;
    if (level.format === 'bullet') return '•';
    if (level.format === 'none') return '';
    return level.text.replace(/%(\d)/g, (_, d: string) => numeral(counts[Number(d) - 1] ?? 1, levels.get(Number(d) - 1)?.format ?? 'decimal')).trim();
  }
}

/** In a run of Word's Symbol font, ordinary characters stand for its signs as well */
const fromSymbolFont = (s: string) => s.replace(/[\u0000-\u00ff\uf000-\uf0ff]/g, (c) => {
  const code = c.charCodeAt(0) & 0xff;
  const sign = readSymbolFont(String.fromCharCode(0xf000 + code));
  return sign >= '\uf000' ? String.fromCharCode(code) : sign;
});

interface Piece {
  kind: 'text' | 'math' | 'display' | 'image' | 'box' | 'lost-equation';
  text: string;
  bold?: boolean;
  size?: number;
  script?: 'sup' | 'sub';
  /** Equation number typed inside the equation */
  number?: string;
  image?: WordImage;
  alt?: string;
  box?: Element;
}

const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const LOWERED = '₀₁₂₃₄₅₆₇₈₉';
const raise = (s: string) => s.replace(/\d/g, (d) => RAISED[Number(d)]).replace(/[-−–]/g, '⁻').replace(/\+/g, '⁺');
const lower = (s: string) => s.replace(/\d/g, (d) => LOWERED[Number(d)]).replace(/[-−–]/g, '₋').replace(/\+/g, '₊');

/** One letter set apart, which can carry a subscript the way a variable does */
const VARIABLE = /(^|[^\p{L}\p{N}$\\])([A-Za-z\p{Script=Greek}])$/u;
const scriptTex = (s: string) => (s.length > 1 && /^[A-Za-z][A-Za-z\s-]*$/.test(s) ? `\\text{${s}}` : s.replace(/([%#&_{}])/g, '\\$1'));

/** Puts the pieces of a paragraph together. Inline mathematics becomes `$TeX$`. */
function assemble(pieces: Piece[]): string {
  let out = '';
  /** Whether `out` ends in a variable with a script that can take another one */
  let open = false;
  const merged: Piece[] = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if (last && p.kind === 'text' && last.kind === 'text' && p.script === last.script) merged[merged.length - 1] = { ...last, text: last.text + p.text };
    else merged.push(p);
  }
  for (const p of merged) {
    const wasOpen = open;
    open = false;
    if (p.kind === 'math') {
      if (p.text) out += `$${p.text}$`;
      continue;
    }
    if (p.kind === 'lost-equation') out += ' [equation] ';
    if (p.kind !== 'text') continue;
    const s = p.text.trim();
    if (!p.script || !s) {
      out += p.text;
      continue;
    }
    const lead = p.text.match(/^\s*/)?.[0] ?? '';
    const trail = p.text.match(/\s*$/)?.[0] ?? '';
    out += lead;
    const mark = p.script === 'sup' ? '^' : '_';
    const variable = lead ? null : out.match(VARIABLE);
    if (wasOpen && !lead) {
      out = `${out.slice(0, -1)}${mark}{${scriptTex(s)}}$`;
      open = true;
    } else if (p.script === 'sup' && /^(?:st|nd|rd|th)$/.test(s) && /\d$/.test(out)) out += s;
    else if (p.script === 'sup' && /^[-−–+]\d+$|^\d*[-−–+]$/.test(s)) out += raise(s);
    else if (p.script === 'sup' && /^\d+$/.test(s) && (/\d$/.test(out) || /(?:^|[^\p{L}])\p{L}{0,2}$/u.test(out)) && !/[.,;:!?)\]”"’]$/.test(out)) out += raise(s);
    // What is left of the raised numbers cites a source or a note
    else if (p.script === 'sup' && /^\d+(?:\s*[,–−-]\s*\d+)*$/.test(s)) out += `^${s.replace(/\s/g, '')}`;
    else if (p.script === 'sup' && /^[*†‡]$/.test(s)) out += `^${s}`;
    else if (p.script === 'sub' && /^[-−–+]?\d+$/.test(s)) out += lower(s);
    else if (variable) {
      out = `${out.slice(0, -variable[2].length)}$${variable[2]}${mark}{${scriptTex(s)}}$`;
      open = true;
    } else out += `$${mark}{${scriptTex(s)}}$`;
    if (trail) {
      out += trail;
      open = false;
    }
  }
  return tidy(out);
}

const tidy = (s: string) => s.replace(/[\u200b\u2060\u00ad\ufeff]/g, '').replace(/\s+/g, ' ').trim();

const CAPTION = /^((?:Supplementary|Supporting|Extended Data)\s+)?(Figure|Fig\.?|Scheme|Chart|Graph|Plate|Table|Tab\.?|Algorithm|Listing)\s*((?:[A-Z]\.?)?\d+(?:[.-]\d+)*[a-z]?|[IVXL]+)\b\s*([.:|–—-])?/i;
const REFERENCES = /^(?:[\dIVX]+(?:\.\d+)*\.?\s+)?(?:references|bibliography|literature cited|works cited|reference list|references and notes|notes and references|references cited)\s*:?$/i;
const BACK_MATTER = /^(?:[\dIVX]+(?:\.\d+)*\.?\s+)?(?:acknowled?ge?ments?|author contributions?|competing interests?|(?:declaration of )?(?:competing|conflicts?) (?:of )?interests?|funding|credit authorship.*|(?:data|code) availability.*)\s*:?$/i;
/** Names that programs write into the author field */
const NOT_AN_AUTHOR = /^(?:python-docx|microsoft office user|office|user|admin(?:istrator)?|owner|windows user|author|unknown|un-named|apache poi|openpyxl|pandoc|claude|chatgpt|)$/i;
const EQUATION_NUMBER = /^\(\s*([A-Z]?\.?\d+(?:[.-]\d+)*[a-z]?)\s*\)$/;

interface Item {
  block: ReadingBlock;
  picture?: WordPicture;
  /** Set on paragraphs only */
  style?: string;
  size?: number;
  bold?: boolean;
  isStyled?: boolean;
  isCentred?: boolean;
  isBullet?: boolean;
  isCaption?: boolean;
  inBox?: boolean;
  alt?: string;
}

class WordReader {
  items: Item[] = [];
  /** Why each text node was left out, or that it is read */
  roles = new Map<Node, string>();
  private styles: Styles;
  private lists: Lists;
  private files = new Map<string, string>();
  private notes = new Map<string, Element>();
  private noteCount = 0;
  private waiting: ReadingBlock[] = [];
  private role = READ;
  private boxes = 0;
  /** For each field that is open: whether its result has begun. Before that comes its code. */
  private fields: boolean[] = [];

  constructor(parts: WordParts) {
    this.styles = new Styles(parts.styles);
    this.lists = new Lists(parts.numbering);
    for (const r of kids(child(parts.relationships, 'Relationships') ?? parts.relationships)) {
      const target = r.getAttribute('Target') ?? '';
      if (r.getAttribute('TargetMode') !== 'External') this.files.set(r.getAttribute('Id') ?? '', target.startsWith('/') ? target.slice(1) : `word/${target}`.replace(/\/[^/]+\/\.\.(?=\/)/g, '').replace(/^word\/\.\.\//, ''));
    }
    for (const [kind, xml] of [['footnote', parts.footnotes], ['endnote', parts.endnotes]] as const)
      for (const n of kids(child(xml, `${kind}s`) ?? xml)) if (tag(n) === kind && !n.getAttribute('w:type')) this.notes.set(`${kind} ${n.getAttribute('w:id')}`, n);
  }

  /** Runs `work` with the text it meets marked as left out for this reason */
  private as<T>(role: string, work: () => T): T {
    const before = this.role;
    this.role = role;
    try {
      return work();
    } finally {
      this.role = before;
    }
  }

  private leave(n: Node, role: string): void {
    for (const t of find(n, ['t'])) if (!this.roles.has(t)) this.roles.set(t, role);
  }

  flow(parent: Node): void {
    const list = kids(parent);
    list.forEach((n, i) => {
      const t = tag(n);
      if (t === 'p') this.paragraph(n);
      else if (t === 'tbl') this.table(n, list[i + 1]);
      else if (t === 'sdt') {
        const gallery = find(child(n, 'sdtPr'), ['docPartGallery'])[0]?.getAttribute('w:val') ?? '';
        if (/table of contents/i.test(gallery)) this.leave(n, 'table of contents');
        else this.flow(child(n, 'sdtContent') ?? n);
      } else if (['ins', 'moveTo', 'customXml', 'smartTag'].includes(t)) this.flow(n);
    });
  }

  private push(item: Item): void {
    if (this.boxes) item.inBox = true;
    this.items.push(item);
  }

  private paragraph(p: Element): void {
    const pPr = child(p, 'pPr');
    const style = val(pPr, 'pStyle');
    const name = this.styles.name(style);
    if (/^(?:toc(?: ?\d|\s*heading)|table of figures|header|footer)/.test(name)) return this.leave(p, 'table of contents');

    const pieces = this.pieces(p, style);
    const label = this.listLabel(pPr, style, pieces.some((x) => x.text.trim() || x.kind === 'image'));
    const letters = pieces.filter((x) => x.kind === 'text' && /[\p{L}\d]/u.test(x.text));
    const level = whole(val(pPr, 'outlineLvl'));
    const styled = level !== undefined ? (level < 9 ? level + 1 : undefined) : this.styles.headingLevel(style);
    const meta: Partial<Item> = {
      style: name,
      size: Math.max(0, ...letters.map((x) => x.size ?? 20)),
      bold: letters.length > 0 && letters.every((x) => x.bold),
      isCentred: val(pPr, 'jc') === 'center',
      isBullet: label === '•',
    };

    // A lone equation is a display, even when Word stores it as inline
    const maths = pieces.filter((x) => x.kind === 'math' || x.kind === 'lost-equation');
    const words = assemble(pieces.filter((x) => x.kind === 'text'));
    if (maths.length === 1 && maths[0].kind === 'math' && (!words || EQUATION_NUMBER.test(words) || /^[.,;]$/.test(words)) && !label) maths[0].kind = 'display';
    const isLostDisplay = maths.length === 1 && maths[0].kind === 'lost-equation' && (!words || EQUATION_NUMBER.test(words));

    let current: Piece[] = [];
    let prefix = label ? `${label} ` : '';
    const images: Piece[] = [];
    let equation: ReadingBlock | null = null;
    const flush = () => {
      const text = assemble(current);
      current = [];
      if (!text) return;
      const number = text.match(EQUATION_NUMBER);
      if (number && equation && !equation.label) {
        equation.label = `Equation (${number[1]})`;
        return;
      }
      // A full stop after a displayed equation
      if (!/[\p{L}\p{N}$]/u.test(text) && !prefix) return;
      const long = text.length > 300;
      const caption = !label && (/(?:^|\s)caption$/.test(name) || (CAPTION.test(text) && (Boolean(text.match(CAPTION)?.[4]) || Boolean(letters[0]?.bold && !meta.bold))));
      if (styled && !long && !caption) this.push({ ...meta, isStyled: true, block: { kind: 'heading', page: 1, text: prefix + text, level: styled } });
      else this.push({ ...meta, isCaption: caption, block: { kind: 'prose', page: 1, text: prefix + text } });
      prefix = '';
    };
    for (const piece of pieces) {
      if (piece.kind === 'image') images.push(piece);
      else if (piece.kind === 'display' || (piece.kind === 'lost-equation' && isLostDisplay)) {
        flush();
        if (!piece.text && piece.kind === 'display') continue;
        const block: ReadingBlock = { kind: 'equation', page: 1, text: '', ...(piece.kind === 'display' ? { tex: piece.text } : {}), ...(piece.number ? { label: `Equation (${piece.number})` } : {}) };
        equation = block;
        this.push({ block, ...(piece.image ? { picture: { kind: 'images', rows: [[piece.image]] } } : {}) });
      } else if (piece.kind !== 'box') current.push(piece);
    }
    // "(3)" set before its equation with a tab
    const early = assemble(current).match(EQUATION_NUMBER);
    if (early && !equation && maths.length === 0 && this.items[this.items.length - 1]?.block.kind === 'equation') equation = this.items[this.items.length - 1].block;
    flush();
    if (images.length) this.pushImages([images]);
    for (const piece of pieces) if (piece.kind === 'box' && piece.box) this.inBox(() => this.flow(piece.box as Element));
    this.endNotes();
  }

  private inBox(work: () => void): void {
    this.boxes++;
    work();
    this.boxes--;
  }

  private endNotes(): void {
    for (const block of this.waiting.splice(0)) this.push({ block });
  }

  private pushImages(rows: Piece[][]): void {
    const alt = rows.flat().map((p) => p.alt ?? '').filter(Boolean).join(' ');
    this.push({ block: { kind: 'figure', page: 1, text: '' }, alt, picture: { kind: 'images', rows: rows.map((r) => r.map((p) => p.image as WordImage)) } });
  }

  private listLabel(pPr: Element | undefined, style: string | null, hasContent: boolean): string {
    const numPr = child(pPr, 'numPr');
    const numId = val(numPr, 'numId') ?? this.styles.get(style, 'numId');
    if (!numId || numId === '0' || !hasContent) return '';
    return this.lists.next(numId, whole(val(numPr, 'ilvl')) ?? this.styles.get(style, 'level') ?? 0);
  }

  private pieces(p: Node, style: string | null, out: Piece[] = []): Piece[] {
    for (const n of kids(p)) {
      const t = tag(n);
      if (t === 'r') this.run(n, style, out);
      else if (t === 'oMath') this.math(n, 'math', out);
      else if (t === 'oMathPara') for (const m of kids(n).filter((k) => tag(k) === 'oMath')) this.math(m, 'display', out);
      else if (t === 'del' || t === 'moveFrom') this.leave(n, 'deleted text');
      else if (t === 'sdt') this.pieces(child(n, 'sdtContent') ?? n, style, out);
      else if (!/Pr$/.test(t)) this.pieces(n, style, out);
    }
    return out;
  }

  private math(n: Element, kind: 'math' | 'display', out: Piece[]): void {
    const { tex, number } = ommlToTex(n);
    for (const t of find(n, ['t'])) this.roles.set(t, this.role);
    out.push({ kind, text: tex, ...(number ? { number } : {}) });
  }

  private run(r: Element, style: string | null, out: Piece[]): void {
    const rPr = child(r, 'rPr');
    const own = lookOf(rPr);
    const runStyle = val(rPr, 'rStyle');
    if (this.styles.look('hidden', own, runStyle, style)) return this.leave(r, 'hidden text');
    const vertical = val(rPr, 'vertAlign');
    const look: Partial<Piece> = {
      bold: Boolean(this.styles.look('bold', own, runStyle, style)),
      size: this.styles.look('size', own, runStyle, style) ?? 20,
      ...(vertical === 'superscript' ? { script: 'sup' } : vertical === 'subscript' ? { script: 'sub' } : {}),
    };
    const add = (text: string) => {
      if (text && !this.fields.includes(false)) out.push({ kind: 'text', ...look, text });
    };
    for (const n of kids(r)) {
      const t = tag(n);
      if (t === 't') {
        const raw = n.textContent ?? '';
        this.roles.set(n, this.fields.includes(false) ? 'field codes' : this.role);
        add((own.symbolFont ? fromSymbolFont(raw) : raw).replace(/\$/g, '＄'));
      } else if (t === 'tab' || t === 'cr' || t === 'ptab') add(' ');
      else if (t === 'br') {
        if (!/page|column/.test(n.getAttribute('w:type') ?? '')) add(' ');
      } else if (t === 'noBreakHyphen') add('-');
      else if (t === 'sym') {
        const code = String.fromCharCode(parseInt(n.getAttribute('w:char') ?? '20', 16));
        add(/^symbol$/i.test(n.getAttribute('w:font') ?? '') ? fromSymbolFont(code) : '•');
      } else if (t === 'fldChar') {
        const type = n.getAttribute('w:fldCharType');
        if (type === 'begin') this.fields.push(false);
        else if (type === 'separate') this.fields[this.fields.length - 1] = true;
        else this.fields.pop();
      } else if (t === 'footnoteReference' || t === 'endnoteReference') this.note(t.replace('Reference', ''), n, out);
      else if (t === 'drawing' || t === 'pict' || t === 'object') this.drawing(n, out);
      else if (t === 'AlternateContent') this.alternate(n, out);
    }
  }

  /** The same drawing for new and for old versions of Word: only one of them is read */
  private alternate(n: Element, out: Piece[]): void {
    const [choice, fallback] = [child(n, 'Choice'), child(n, 'Fallback')];
    const useful = (e: Element | undefined) => find(e, ['blip', 'txbxContent', 'imagedata', 'chart']).length > 0;
    const chosen = useful(choice) || !useful(fallback) ? choice : fallback;
    const other = chosen === choice ? fallback : choice;
    if (other) this.leave(other, 'second copy for old versions of Word');
    for (const k of kids(chosen)) this.drawing(k, out);
  }

  private drawing(n: Element, out: Piece[]): void {
    if (tag(n) === 'AlternateContent') return this.alternate(n, out);
    const nested = find(n, ['AlternateContent']);
    const boxes = find(n, ['txbxContent']);
    const extent = find(n, ['extent'])[0];
    const size = { width: Number(extent?.getAttribute('cx')) || 0, height: Number(extent?.getAttribute('cy')) || 0 };
    const shape = find(n, ['shape'])[0]?.getAttribute('style') ?? '';
    const points = (side: string) => Number(shape.match(new RegExp(`(?:^|;)\\s*${side}:\\s*([\\d.]+)pt`))?.[1] ?? 0) * 12700;
    if (!size.width) Object.assign(size, { width: points('width'), height: points('height') });
    const about = find(n, ['docPr'])[0]?.getAttribute('descr') ?? find(n, ['shape'])[0]?.getAttribute('alt') ?? '';
    const alt = /generated|^(?:[A-Z]:\\|https?:)|\.\w{3,4}$|^\W*$/i.test(about) ? '' : tidy(about).replace(/\$/g, '＄');

    const program = find(n, ['OLEObject'])[0]?.getAttribute('ProgID') ?? '';
    const old = find(n, ['imagedata']);
    const blips = find(n, ['blip']);
    const isEquation = /^Equation/i.test(program);
    const fileOf = (id: string | null) => (id && this.files.get(id)) || null;
    if (isEquation) out.push({ kind: 'lost-equation', text: '', image: { ...size, file: fileOf(old[0]?.getAttribute('r:id') ?? null), what: 'equation' } });
    else if (blips.length || old.length) {
      for (const b of [...blips, ...old]) {
        const isBlip = tag(b) === 'blip';
        const rect = isBlip ? find(b.parentNode, ['srcRect'])[0] : undefined;
        const crop = rect && (['l', 't', 'r', 'b'].map((s) => Math.min(0.95, Math.max(0, Number(rect.getAttribute(s) ?? 0) / 100000))) as WordImage['crop']);
        const own = isBlip && blips.length > 1 ? find(b.parentNode?.parentNode, ['ext']).find((e) => e.getAttribute('cx')) : undefined;
        const mine = own ? { width: Number(own.getAttribute('cx')), height: Number(own.getAttribute('cy')) } : size;
        out.push({ kind: 'image', text: '', alt, image: { ...mine, file: fileOf(b.getAttribute(isBlip ? 'r:embed' : 'r:id')), ...(crop?.some(Boolean) ? { crop } : {}), what: program ? 'embedded object' : 'picture' } });
      }
    } else if (find(n, ['chart']).length) out.push({ kind: 'image', text: '', alt, image: { ...size, file: null, what: 'chart' } });
    else if (find(n, ['relIds']).length) out.push({ kind: 'image', text: '', alt, image: { ...size, file: null, what: 'diagram' } });
    for (const box of boxes) out.push({ kind: 'box', text: '', box });
    if (!boxes.length) for (const a of nested) this.alternate(a, out);
  }

  private note(kind: string, mark: Element, out: Piece[]): void {
    const n = this.notes.get(`${kind} ${mark.getAttribute('w:id')}`);
    if (!n) return;
    const custom = Boolean(mark.getAttribute('w:customMarkFollows'));
    const label = custom ? undefined : String(++this.noteCount);
    if (label) out.push({ kind: 'text', script: 'sup', text: label });
    const text = this.as(READ, () => kids(n).filter((k) => tag(k) === 'p').map((p) => assemble(this.pieces(p, val(child(p, 'pPr'), 'pStyle')).map((x) => (x.kind === 'display' ? { ...x, kind: 'math' as const } : x)))).filter(Boolean).join(' '));
    if (text) this.waiting.push({ kind: 'footnote', page: 1, text, ...(label ? { label } : {}) });
  }

  private table(tbl: Element, next: Element | undefined): void {
    const unwrap = (n: Element, name: string): Element[] => kids(n).flatMap((k) => (tag(k) === name ? [k] : ['sdt', 'sdtContent', 'ins', 'customXml'].includes(tag(k)) ? unwrap(k, name) : []));
    const rows = unwrap(tbl, 'tr').filter((r) => {
      const gone = Boolean(at(r, 'trPr', 'del'));
      if (gone) this.leave(r, 'deleted text');
      return !gone;
    });
    const cells = rows.map((r) => unwrap(r, 'tc'));
    const flat = cells.flat();
    const textOf = (n: Node) => find(n, ['t']).map((t) => t.textContent ?? '').join('');
    const words = flat.reduce((sum, c) => sum + countWords(textOf(c)), 0);
    const full = flat.filter((c) => textOf(c).trim());
    const flowCells = () => this.inBox(() => flat.forEach((c) => this.flow(c)));

    // A frame around pictures, with at most their captions and letters
    if (find(tbl, ['blip', 'imagedata']).length) {
      const paragraphs = find(tbl, ['p']);
      const captions = paragraphs.filter((p) => CAPTION.test(textOf(p).trim()));
      const other = paragraphs.filter((p) => !captions.includes(p)).reduce((sum, p) => sum + countWords(textOf(p)), 0);
      if (captions.length > 1 || other > 15) return flowCells();
      const read = this.as(FLOATS, () => cells.map((row) => row.flatMap((c) => find(c, ['p']).filter((p) => !captions.includes(p)).flatMap((p) => this.pieces(p, null).filter((x) => x.kind === 'image')))));
      if (read.flat().length) this.pushImages(read.filter((r) => r.length));
      for (const c of captions) this.paragraph(c);
      return;
    }
    // Equations are often lined up with their numbers in a table without lines
    const isMath = (c: Element) => find(c, ['oMath']).length > 0;
    if (cells.every((row) => row.some(isMath) && row.every((c) => isMath(c) || !textOf(c).trim() || EQUATION_NUMBER.test(textOf(c).trim())) && row.length <= 3) && flat.length <= 3 * rows.length && !CAPTION.test(textOf(next ?? tbl).trim())) return flowCells();
    // A box around ordinary paragraphs
    if (cells.every((row) => row.length <= 1)) return flowCells();
    // Without a caption nobody would look for the picture, so a table of sentences is read cell by cell
    const hasCaption = Boolean(this.items[this.items.length - 1]?.isCaption) || (next !== undefined && tag(next) === 'p' && CAPTION.test(textOf(next).trim()));
    if (!hasCaption && full.length && words >= 8 * full.length) return flowCells();

    const table = this.as(FLOATS, () => this.grid(rows, cells));
    this.push({ block: { kind: 'table', page: 1, text: '' }, picture: { kind: 'table', table } });
    this.endNotes();
  }

  private grid(rows: Element[], cells: Element[][]): WordTable {
    const open = new Map<number, TableCell>();
    const out = rows.map((r, i) => {
      let column = whole(val(child(r, 'trPr'), 'gridBefore')) ?? 0;
      const row: WordTable['rows'][number] = { cells: [], isHeader: isOn(child(r, 'trPr'), 'tblHeader') ?? i === 0 };
      for (const c of cells[i]) {
        const tcPr = child(c, 'tcPr');
        const colSpan = Math.max(1, whole(val(tcPr, 'gridSpan')) ?? 1);
        const merge = child(tcPr, 'vMerge');
        const above = merge && merge.getAttribute('w:val') !== 'restart' ? open.get(column) : undefined;
        if (above) above.rowSpan++;
        else {
          const paragraphs = find(c, ['p']);
          const align = val(child(paragraphs[0], 'pPr'), 'jc');
          const cell: TableCell = {
            lines: paragraphs.map((p) => this.cellLine(p)).filter((l) => l.length),
            colSpan,
            rowSpan: 1,
            align: align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'right' : 'left',
          };
          row.cells.push({ column, cell });
          if (merge) open.set(column, cell);
          else open.delete(column);
        }
        column += colSpan;
      }
      return row;
    });
    const columns = Math.max(1, ...out.flatMap((r) => r.cells.map((c) => c.column + c.cell.colSpan)));
    return { columns, rows: out };
  }

  private cellLine(p: Element): CellRun[] {
    const pPr = child(p, 'pPr');
    const style = val(pPr, 'pStyle');
    const line: CellRun[] = [];
    const math = (n: Element, script?: 'sup' | 'sub') => {
      for (const k of kids(n)) {
        const t = tag(k);
        if (t === 't') line.push({ text: k.textContent ?? '', ...(script ? { script } : {}) });
        else if (t === 'sup' || t === 'sub') math(k, t);
        else if (t === 'den') {
          line.push({ text: '/' });
          math(k, script);
        } else if (!/Pr$/.test(t)) math(k, script);
      }
    };
    const label = this.listLabel(pPr, style, find(p, ['t']).length > 0);
    if (label) line.push({ text: `${label} ` });
    // Word's mathematics is written out flat inside a table's picture
    const walk = (n: Element) => {
      for (const k of kids(n)) {
        if (tag(k) === 'oMath') {
          find(k, ['t']).forEach((t) => this.roles.set(t, this.role));
          math(k);
        } else if (tag(k) === 'r')
          for (const x of this.plainRun(k, style)) line.push({ text: x.text.replace(/＄/g, '$'), ...(x.bold ? { bold: true } : {}), ...(x.script ? { script: x.script } : {}) });
        else if (tag(k) === 'del' || tag(k) === 'moveFrom') this.leave(k, 'deleted text');
        else if (!/Pr$/.test(tag(k))) walk(k);
      }
    };
    walk(p);
    return line.some((r) => r.text.trim()) ? line : [];
  }

  private plainRun(r: Element, style: string | null): Piece[] {
    const out: Piece[] = [];
    this.run(r, style, out);
    return out.filter((x) => x.kind === 'text');
  }
}

/** Reads the whole document into blocks, with the pictures that go with them */
export function readDocx(parts: WordParts): WordReading {
  const reader = new WordReader(parts);
  const body = at(parts.document, 'document', 'body') ?? child(parts.document, 'body') ?? parts.document;
  reader.flow(body);

  let items = joinCaptions(reader.items);
  const core = child(parts.core, 'coreProperties') ?? parts.core;
  const property = (name: string) => tidy(child(core, name)?.textContent ?? '');
  let title = findHeadings(items);
  if (title) {
    title.block.kind = 'heading';
    title.block.level = 1;
    items = [title, ...items.filter((i) => i !== title)];
  }

  const creator = property('creator');
  const byline = items.filter((i) => /^(?:authors?|byline)$/.test(i.style ?? '') && i.block.kind === 'prose');
  const under = title && !byline.length ? items[1] : undefined;
  const names = under?.block.kind === 'prose' ? namesIn(under.block.text, creator) : [];
  if (under && names.length) byline.push(under);
  items = items.filter((i) => !byline.includes(i));
  const authors = names.join(', ') || byline.map((i) => i.block.text).join(', ') || (NOT_AN_AUTHOR.test(creator) ? '' : creator.replace(/\s*;\s*/g, ', '));

  const references: string[] = [];
  const kept: Item[] = [];
  let section: 'references' | 'back' | null = null;
  let depth = 0;
  for (const item of items) {
    const { block } = item;
    if (block.kind === 'heading' && item !== title && (!section || (block.level ?? 1) <= depth)) {
      section = REFERENCES.test(block.text) ? 'references' : BACK_MATTER.test(block.text) ? 'back' : null;
      depth = block.level ?? 1;
      if (section === 'references') continue;
    }
    if (block.kind === 'prose' && (section === 'references' || /bibliography/.test(item.style ?? ''))) {
      references.push(block.text);
      continue;
    }
    if (section === 'back') block.isBackMatter = true;
    kept.push(item);
  }

  const pictures = new Map<ReadingBlock, WordPicture>();
  for (const i of kept) {
    if (!i.picture) continue;
    // The whole picture: there is no page to cut it from
    i.block.box = [0, 0, 1, 1];
    pictures.set(i.block, i.picture);
  }

  const doc: ReadingDocument = {
    title: (title?.block.text ?? property('title')).replace(/＄/g, '$'),
    authors,
    blocks: kept.map((i) => i.block),
    references,
    audit: { unaccounted: find(body, ['t']).filter((t) => !reader.roles.has(t)).reduce((n, t) => n + countWords(t.textContent ?? ''), 0) },
  };
  return { doc, pictures };
}

/** Gives each figure and table its caption, from just below or just above it */
function joinCaptions(items: Item[]): Item[] {
  const used = new Set<Item>();
  const isFree = (i: Item | undefined): i is Item => Boolean(i && (i.block.kind === 'figure' || i.block.kind === 'table') && !i.block.text);
  items.forEach((caption, at) => {
    if (!caption.isCaption) return;
    const { text } = caption.block;
    const m = text.match(CAPTION);
    const isTable = m ? /^tab/i.test(m[2]) : /table/.test(caption.style ?? '') || items[at + 1]?.block.kind === 'table';
    const [above, below] = [items[at - 1], items[at + 1]].map((i) => (isFree(i) ? i : undefined));
    const wanted = isTable ? 'table' : 'figure';
    const first = isTable ? [below, above] : [above, below];
    const target = first.find((i) => i?.block.kind === wanted) ?? first.find(Boolean);
    if (!target) return;
    // Panels stored one under another belong to the same figure
    if (target === above && target.picture?.kind === 'images')
      for (let k = at - 2; isFree(items[k]) && items[k].picture?.kind === 'images' && !used.has(items[k]); k--) {
        target.picture.rows.unshift(...(items[k].picture as { rows: WordImage[][] }).rows);
        used.add(items[k]);
      }
    target.block.text = text;
    if (m) {
      target.block.kind = wanted;
      const word = m[2].replace(/^fig\.?$/i, 'Figure').replace(/^tab\.?$/i, 'Table');
      target.block.label = `${m[1] ?? ''}${word[0].toUpperCase()}${word.slice(1).toLowerCase()} ${m[3]}`;
    }
    used.add(caption);
  });
  const kept = items.filter((i) => !used.has(i));
  for (const i of kept) if ((i.block.kind === 'figure' || i.block.kind === 'table') && !i.block.text && i.alt) i.block.text = i.alt;
  return kept;
}

/** Sections that a document can open with, where it has no title */
const OPENING_SECTION = /^(?:[\dIVX]+[.)]|(?:abstract|summary|introduction|background|overview|aims?|objectives?|goals?|contents|table of contents)\W*$)/i;

/** A first line that stands out only by its place: bold, centred or a little larger, above the authors or the first heading. */
function firstLineTitle(items: Item[], body: number, hasHeadings: boolean): Item | undefined {
  const [first, next] = items.filter((i) => !i.inBox && i.block.kind !== 'figure');
  const text = first?.block.text ?? '';
  if (first?.block.kind !== 'prose' || first.isCaption || first.isBullet || text.length > 250 || /[.,;:]$/.test(text) || !/\p{L}{3}/u.test(text) || OPENING_SECTION.test(text)) return undefined;
  const isLarge = (first.size ?? 0) > body;
  if (!first.bold && !isLarge && !first.isCentred) return undefined;
  if (isLarge || !hasHeadings) return first;
  // Where the headings are bold too, what follows tells a title from the first of them
  const { kind, text: below } = next?.block ?? { kind: 'prose', text: '' };
  return kind === 'heading' || (below.length < 200 && !/[.!?:]$/.test(below)) ? first : undefined;
}

/** The people named on the line under a title. One name alone could be a subtitle, so something has to speak for it. */
function namesIn(line: string, creator: string): string[] {
  const text = line.replace(/\$\^\{[^{}$]*\}\$|\^[\p{L}\d,*†‡§−-]+|[¹²³⁰-⁹*†‡§]/gu, '').replace(/^(?:by|authors?:)\s+/i, '');
  if (line.length > 400) return [];
  const { names, others } = readNames(text);
  const isSure = names.length > 1 || text.length < line.length || names[0] === creator || /\b\p{Lu}\./u.test(text);
  return others.length || !isSure ? [] : names;
}

/**
 * Finds the headings of people who set them by hand, in bold or larger type, and returns the
 * document's title if it has one.
 */
function findHeadings(items: Item[]): Item | undefined {
  const sizes = new Map<number, number>();
  for (const i of items) if (i.block.kind === 'prose' && i.size) sizes.set(i.size, (sizes.get(i.size) ?? 0) + i.block.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 20;
  const firstLong = items.findIndex((i) => i.block.kind === 'prose' && i.block.text.length > 200);
  const front = firstLong < 0 ? Math.min(3, items.length) : firstLong;

  const looksLikeHeading = (i: Item) => {
    const { kind, text } = i.block;
    if (kind !== 'prose' || i.isCaption || i.isBullet || text.length > 160 || /[.,;]$/.test(text) || !/\p{L}/u.test(text)) return false;
    return Boolean(i.bold) || (i.size ?? 0) >= body * 1.15;
  };
  const byHand = items.filter(looksLikeHeading);

  let title = items.find((i) => i.style === 'title');
  if (!title) {
    const early = items.slice(0, front + 1).filter((i) => !i.inBox && (i.isStyled || byHand.includes(i)) && i.block.text.length <= 250);
    const largest = early.reduce<Item | undefined>((a, b) => ((b.size ?? 0) > (a?.size ?? 0) ? b : a), undefined);
    const others = items.filter((i) => i !== largest && (i.isStyled || byHand.includes(i)));
    if (largest && (largest.size ?? 0) > body && others.every((i) => (i.size ?? 0) < (largest.size ?? 0))) title = largest;
    // Also a single "Heading 1" at the top, with every section below it
    const top = items[0];
    if (!title && top?.isStyled && top.block.level === 1 && others.length && !items.some((i) => i !== top && i.isStyled && i.block.level === 1)) title = top;
    title ??= firstLineTitle(items, body, others.length > 0);
  }

  const hasStyles = items.some((i) => i.isStyled && i !== title);
  const levels = [...new Set(byHand.filter((i) => i !== title && !i.inBox && items.indexOf(i) >= front - 1).map((i) => i.size ?? 0))].sort((a, b) => b - a);
  for (const i of byHand) {
    if (i === title) continue;
    const at = items.indexOf(i);
    // Names, dates and subtitles come before the text begins; only the last line there can head it
    if (at < front - 1 && !i.inBox) continue;
    if (at === items.length - 1) continue;
    const dots = i.block.text.match(/^\d+((?:\.\d+)*)\.?\s/)?.[1].split('.').length ?? 1;
    const bySize = (i.size ?? 0) < body && levels[0] > body ? 3 : levels.indexOf(i.size ?? 0) + 1 || 3;
    i.block.kind = 'heading';
    i.block.level = i.inBox || hasStyles ? 3 : Math.min(3, Math.max(bySize, dots));
  }
  return title;
}
