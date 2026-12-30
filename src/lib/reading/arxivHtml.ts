import { countWords, FLOATS, type HtmlDocument, READ, type ReadingBlock, type ReadingDocument } from './blocks.ts';
import { tidyNames } from './authors.ts';
import { attr, classes, ELEMENT, find, has, isInvisible, isMath, kids, leaves, tag, TEXT } from './dom.ts';
import { pairFloats } from './floatPairs.ts';
import { cellText, isGrid, isTabular, plainCell, readHtmlTable } from './htmlTable.ts';
import type { PdfPageText } from './pdfLines.ts';
import { allAtOnce, type Steps } from './steps.ts';

/**
 * Reads arXiv's own HTML version of a paper (made from the LaTeX source by LaTeXML).
 *
 * The page is walked once. Every piece of text gets exactly one role: it is read, or it is left
 * out for a named reason. What no rule claimed is counted as `unaccounted`, so nothing can
 * disappear unnoticed. The walk uses only childNodes, tagName and getAttribute, and nothing from
 * the page is ever inserted into the app's own document.
 */

const EQUATIONS = 'displayed equations';
const FRONT = 'title and authors';
const MARKS = 'footnote marks';
const CODE = 'code listings';

/* ------------------------------------------------------------------ TeX */

/** The end of the group that opens at `i` (index just past its closing brace) */
function groupEnd(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return j + 1;
  }
  return s.length;
}

/** Rewrites `\name[opt]{a}{b}…`, giving `make` the contents of the braces */
function command(s: string, name: RegExp, args: number, make: (args: string[], name: string) => string): string {
  const re = new RegExp(`\\\\(${name.source})(?![a-zA-Z@])\\*?`, 'g');
  let out = '';
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    let i = re.lastIndex;
    const found: string[] = [];
    while (s[i] === ' ') i++;
    while (s[i] === '[') i = s.indexOf(']', i) + 1 || s.length;
    while (found.length < args) {
      while (s[i] === ' ') i++;
      if (s[i] !== '{') break;
      const end = groupEnd(s, i);
      found.push(s.slice(i + 1, end - 1));
      i = end;
    }
    if (found.length < args) continue;
    out += s.slice(at, m.index) + make(found, m[1]);
    at = i;
    re.lastIndex = i;
  }
  return out + s.slice(at);
}

/** `\text{if $x$ is}` becomes `\text{if }x\text{ is}`: dollars mark inline maths in our text */
function splitTextMath(s: string): string {
  return command(s, /text|mbox|hbox|textrm|textup|textnormal|textit|textbf|textsf|texttt/, 1, ([body], name) => {
    const cmd = name === 'mbox' || name === 'hbox' ? 'text' : name;
    if (!body.trim()) return body ? '\\ ' : '';
    const parts = body.replace(/\\\$/g, '\\textdollar ').split('$');
    if (parts.length < 3) return `\\${cmd}{${parts.join('')}}`;
    return parts.map((p, i) => (!p ? '' : i % 2 ? `{${cleanTex(p)}}` : `\\${cmd}{${p}}`)).join('');
  });
}

/** Removes what LaTeXML leaves in a formula's TeX that means nothing to a reader or to KaTeX */
export function cleanTex(raw: string): string {
  let s = raw
    .replace(/(\\[a-zA-Z]+)?(\\?)%[ \t]*\r?\n\s*/g, (all, cmd, esc) => (esc ? all : cmd ? `${cmd} ` : ''))
    .replace(/[\u200b\u2060-\u2064\u00ad]/g, '')
    .replace(/\s+/g, ' ');
  s = command(s, /label|definecolor|lx@[a-zA-Z@]*label|phantomsection|mathversion/, 1, () => '');
  s = command(s, /lx@glossaries@gls@link/, 3, ([, , body]) => body);
  s = command(s, /ref|eqref|cite|autoref|cref|footnotemark/, 1, () => '');
  s = command(s, /parbox/, 2, ([, body]) => `\\text{${body.replace(/\\(?:begin|end)\{[a-z]+\}/g, ' ')}}`);
  s = command(s, /textcolor|colorbox/, 2, ([, body]) => body);
  s = command(s, /color|pagecolor/, 1, () => '');
  s = command(s, /mathds|mathbbm|mathbbold|mdmathbb|mathbbmss/, 1, ([b]) => `\\mathbb{${b}}`);
  s = command(s, /ensuremath|lefteqn|protect|smash/, 1, ([b]) => `{${b}}`);
  s = command(s, /adjustbox|scalebox/, 2, ([, b]) => `{${b}}`);
  s = command(s, /resizebox/, 3, ([, , b]) => `{${b}}`);
  s = command(s, /textsc|textsl|emph|textmd|textulf/, 1, ([b]) => `\\text{${b}}`);
  s = command(s, /nicefrac|sfrac/, 2, ([a, b]) => `\\frac{${a}}{${b}}`);
  s = command(s, /operatornamewithlimits/, 1, ([b]) => `\\operatorname*{${b}}`);
  s = s.replace(/\\hbox\s*to\s*-?[\d.]+\s*(?:pt|em|ex)/g, '\\hbox').replace(/\\(?:hss|hfilll?)(?![a-zA-Z@])/g, ' ');
  // \text{\text{…}} is one text, and the dollars inside it pair up only when it is written as one
  for (let before = ''; before !== s; ) {
    before = s;
    s = command(s, /text|mbox|hbox/, 1, ([b], name) => (/^\s*\\text\{/.test(b) && groupEnd(b, b.indexOf('{')) === b.trimEnd().length ? b.trim() : `\\${name}{${b}}`));
  }
  s = splitTextMath(s);
  // siunitx: "=$0.3$" and "\text{\times}{10}^{6}" inside a formula
  s = s.replace(/(^|[^\\])\$+/g, '$1').replace(/\\text\{\s*(\\(?:[,;:!]|times|cdot|pm|mp|sim|approx|leq?|geq?|to|circ|degree))\s*\}/g, '$1 ');
  s = s
    .replace(/\\(?:displaystyle|textstyle|nonumber|notag|leavevmode|nobreak|allowbreak|relax|ignorespaces|unskip|protect|xspace|hfill?|hfilneg|vfill?|strut|null|bgroup|egroup|noindent|centering|normalcolor|normalsize|small|footnotesize|scriptsize|boldmath|unboldmath)(?![a-zA-Z@])/g, ' ')
    .replace(/\\penalty(?![a-zA-Z@])\s*(?:-?\d+)?/g, ' ')
    .replace(/\\(?:raise|lower)\s*-?[\d.]+\s*(?:pt|em|ex|mu)/g, ' ')
    .replace(/\\lx@sectionsign(?![a-zA-Z@])/g, '\\S ')
    .replace(/\\la(?![a-zA-Z@])/g, '\\lesssim ')
    .replace(/\\ga(?![a-zA-Z@])/g, '\\gtrsim ')
    .replace(/(^|[^\\])\\-/g, '$1')
    .replace(/\\begin\{array\}\[\s*\]/g, '\\begin{array}')
    .replace(/\\(?:cr|newline|tabularnewline)(?![a-zA-Z@])/g, '\\\\')
    .replace(/\\\$/g, '\\text{\\textdollar}')
    .replace(/\s+/g, ' ')
    .trim();
  // Trimming can cut the space off a final "\ "
  while (/(?:^|[^\\])(?:\\\\)*\\$/.test(s)) s = s.slice(0, -1).trim();
  return s;
}

/** The functions KaTeX already sets upright, so they keep their own command */
const KNOWN_OPERATOR = /^(?:arc(?:cos|sin|tan)|arg|cosh?|cot|coth|csc|deg|det|dim|exp|gcd|hom|inf|ker|lim|lim(?:inf|sup)|log|max|min|sec|sinh?|sup|tanh?|mod|bmod|pmod|text)$/;

export function texOf(math: Node): string {
  const alt = attr(math, 'alttext');
  if (alt) {
    // An operator the authors declared (\diag, \colim) is unknown to KaTeX, but the page's own
    // MathML spells its name. It also spells labels: \int stays a sign beside E_{\mathrm{int}}
    const names = new Set<string>();
    if (/\\[a-zA-Z]{3,}/.test(alt)) {
      const look = (n: Node): void => {
        const t = tag(n);
        if (t === 'mi' || t === 'mo') {
          const name = (n.textContent || '').normalize('NFKC').trim();
          if (/^[a-zA-Z]{3,}$/.test(name) && !KNOWN_OPERATOR.test(name) && !new RegExp(`(?<![\\\\a-zA-Z])${name}(?![a-zA-Z])`).test(alt)) names.add(name);
        } else if (t !== 'annotation') kids(n).forEach(look);
      };
      look(math);
    }
    let s = alt;
    for (const name of names) s = s.replace(new RegExp(`\\\\${name}(?![a-zA-Z@])`, 'g'), `\\operatorname{${name}}`);
    return cleanTex(s);
  }
  const note = find(math, (n) => tag(n) === 'annotation' && /tex/.test(attr(n, 'encoding')))[0];
  return cleanTex(note?.textContent || '');
}

/* ------------------------------------------------------------------ reading the page */

const BACK_MATTER = /^(?:(?:\d+|[A-Z]|[IVX]+)\.?\s+)?(acknowled?ge?ments?|references|bibliography|literature cited|author contributions?|contributions(?: and acknowled\S+)?|competing interests?|(?:declaration of )?(?:competing|conflicts?) (?:of )?interests?|funding|(?:neurips |paper |reproducibility )*checklist|credit authorship.*|data availability.*|code availability.*)\s*[:.]?$/i;
const INSTITUTION = /\b(?:Universit\S+|Institut\S*|Departments?|Laborator\S+|College|School of|Research (?:Center|Centre|Lab)|Inc\.?|Corporation)\b/i;
/** Often on the author's own line, with several people of one institution as {ann, bob}@mit.edu */
const EMAIL = /(?:\{[^{}@]*\}|[\w.+-]+)\s*@\s*[\w-]+(?:\.[\w-]+)+/g;
const NUMBERED_FLOAT = /^\s*(Extended Data Fig(?:ure|\.)?|Supplementary (?:Figure|Fig\.|Table)|Figure|Fig\.?|Table|Tab\.?|Algorithm|Listing|Scheme|Chart)\s*~?\s*((?:[A-Z]\.?)?\d+(?:[.-]\d+)*[a-z]?|[IVXL]+|[A-Z])\b/i;
const HEADING_LEVEL: Record<string, number> = { part: 1, chapter: 1, section: 1, appendix: 1, abstract: 1, bibliography: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
const RUNIN = ['ltx_title_theorem', 'ltx_title_proof'];
/** A display that interrupts the sentence around it */
const BREAKS_TEXT = (n: Node): boolean => isEquation(n) || isFloat(n) || isTabular(n) || isListing(n) || isPlainBlock(n);

const isEquation = (n: Node) => has(n, 'ltx_equation', 'ltx_equationgroup', 'ltx_eqn_table') || (isMath(n) && attr(n, 'display') === 'block');
const isFloat = (n: Node) => tag(n) === 'figure' || has(n, 'ltx_figure', 'ltx_table', 'ltx_float');
const isListing = (n: Node) => has(n, 'ltx_listing', 'ltx_lstlisting') || tag(n) === 'pre';
const isPicture = (n: Node) => ['svg', 'img', 'object', 'picture', 'canvas', 'video', 'iframe'].includes(tag(n)) || has(n, 'ltx_picture', 'ltx_graphics');
const isNote = (n: Node) => has(n, 'ltx_note');
const isPlainBlock = (n: Node) =>
  ['p', 'div', 'section', 'article', 'ul', 'ol', 'dl', 'li', 'dt', 'dd', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'nav'].includes(tag(n)) ||
  has(n, 'ltx_para', 'ltx_p', 'ltx_inline-logical-block', 'ltx_item', 'ltx_title');

/** Adds a run of text. "Proposition." in bold and "The" after it are set apart in print by a space */
const join = (a: string, b: string): string => (/[a-z]{3}\.$/.test(a) && /^[A-Z][a-z]/.test(b) ? `${a} ${b}` : a + b);

interface Piece {
  block: ReadingBlock;
  /** Pieces of one paragraph share a unit, so that figures and notes go after its end */
  unit: number;
  /** Anchors this text links to */
  refs: string[];
}

interface PendingFloat {
  block: ReadingBlock;
  id: string;
  at: number;
}

interface Context {
  back: boolean;
  /** Notes met in the paragraph being read */
  notes: ReadingBlock[];
}

class PageReader {
  pieces: Piece[] = [];
  floats: PendingFloat[] = [];
  roles = new Map<Node, string>();
  title = '';
  authors: string[] = [];
  /** Notes to the authors' names, printed at the foot of the first page */
  thanks: ReadingBlock[] = [];
  private unit = 0;
  private buffer = '';
  /** What the buffer was made of, in case it turns out to hold no words */
  private recent: Node[] = [];
  private refs: string[] = [];
  private runIn = '';
  /** "1.", "•" or "Theorem 2." waiting for the text it introduces */
  private prefix = '';

  mark(n: Node, role: string): void {
    leaves(n, (leaf) => {
      if (!this.roles.has(leaf)) this.roles.set(leaf, role);
    });
  }

  /** The words of an inline element. Notes are taken out and put in `notes`. */
  inline(n: Node, notes: ReadingBlock[], refs: string[] = this.refs, role = READ): string {
    if (n.nodeType === TEXT) {
      const raw = n.textContent || '';
      // A float's placement option or the box at the end of a proof
      if (/^\s*(?:\[[!htbpH]+\]|[∎□■◻◼])\s*$/.test(raw)) {
        this.roles.set(n, 'page decoration');
        return ' ';
      }
      this.roles.set(n, role);
      if (role === READ) this.recent.push(n);
      return raw.replace(/[\u200b\u2060-\u2064\u00ad\ufeff]/g, '').replace(/\$/g, '＄');
    }
    if (n.nodeType !== ELEMENT || isInvisible(n)) return '';
    if (isMath(n)) {
      this.roles.set(n, role);
      const tex = texOf(n);
      const money = tex.match(/^\\text\{\\textdollar\}\s*([\d.,]*)$/);
      if (money) return `＄${money[1]}`;
      return tex ? `$${tex}$` : '';
    }
    if (isNote(n)) {
      this.note(n, notes);
      return '\u0001';
    }
    if (has(n, 'ltx_ERROR')) {
      this.mark(n, 'conversion errors');
      return ' ';
    }
    if (isPicture(n) || isTabular(n)) {
      this.mark(n, FLOATS);
      return ' ';
    }
    if (tag(n) === 'br') return ' ';
    if (has(n, 'ltx_pubnotes')) {
      // "Thanks: …" inside the title says where the authors work
      this.mark(n, FRONT);
      return ' ';
    }
    if (has(n, 'ltx_rule', 'ltx_pagination')) {
      this.mark(n, 'page decoration');
      return ' ';
    }
    if (has(n, 'ltx_phantom')) {
      // Keeps a space free and is not printed
      this.mark(n, 'page decoration');
      return '';
    }
    if (tag(n) === 'a' && attr(n, 'href').includes('#')) refs.push(attr(n, 'href').replace(/^.*#/, ''));
    let inner = '';
    for (const k of kids(n)) inner = join(inner, this.inline(k, notes, refs, role));
    if (has(n, 'ltx_cite')) {
      // LaTeXML leaves doubled commas and empty brackets around some citations
      inner = inner.replace(/,(\s*,)+/g, ',').replace(/,\s*;/g, ';').replace(/\s*\(\s*\)/g, '');
    }
    if (tag(n) === 'sup' && /^\s*[-−–+]?[\d.,]+\s*$/.test(inner)) return `\u0002${inner.trim().replace(/[−–]/, '-')}\u0003`;
    if (tag(n) === 'sub' && /^\s*\d+\s*$/.test(inner)) return inner.trim().replace(/\d/g, (d) => String.fromCharCode(0x2080 + Number(d)));
    return inner;
  }

  static tidy(s: string): string {
    return s
      // A raised number belongs to the number before it: 10 and a raised -5
      .replace(/(\d+(?:\.\d+)?)\u0002([^\u0003]*)\u0003/g, (_, base, exp) => `$${base}^{${exp}}$`)
      .replace(/\u0002([^\u0003]*)\u0003/g, (_, exp) => `$^{${exp}}$`)
      .replace(/\s*\u0001+\s*(?=[,.;:!?)\]”])/g, '')
      .replace(/\s+\u0001+(?=\s)/g, '')
      .replace(/\u0001/g, '')
      .replace(/\$\$/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/([^\s.…]) (?:([,;])|(\.)(?! ?\.))(?=\s|$)/g, '$1$2$3')
      .trim();
  }

  note(n: Node, notes: ReadingBlock[]): void {
    const outer = kids(n).filter((k) => !has(k, 'ltx_note_mark'));
    if (has(n, 'ltx_role_footnotemark')) return this.mark(n, MARKS);
    const marks = find(n, (k) => has(k, 'ltx_note_mark'));
    const label = (marks[0]?.textContent || '').trim();
    marks.forEach((m) => this.mark(m, MARKS));
    find(n, (k) => has(k, 'ltx_note_type', 'ltx_tag_note', 'ltx_note_name')).forEach((m) => this.mark(m, MARKS));
    const inner: ReadingBlock[] = [];
    const words = (k: Node): string => {
      if (has(k, 'ltx_note_mark', 'ltx_note_type', 'ltx_tag_note', 'ltx_note_name')) return ' ';
      if (k.nodeType === ELEMENT && !isMath(k) && !isNote(k) && kids(k).length && !isPicture(k) && !isTabular(k) && !has(k, 'ltx_ERROR') && !['sup', 'sub', 'a'].includes(tag(k)))
        return (isPlainBlock(k) ? ' ' : '') + kids(k).map(words).join('');
      return this.inline(k, inner);
    };
    const text = PageReader.tidy(outer.map(words).join(''));
    if (text) notes.push({ kind: 'footnote', page: 1, text, ...(label ? { label } : {}) });
    notes.push(...inner);
  }

  /** Adds a piece of running text, noting a bold opening such as "Implementation details." */
  private add(n: Node, ctx: Context): void {
    const text = this.inline(n, ctx.notes);
    if (!this.buffer.trim()) this.runIn = has(n, 'ltx_font_bold') ? PageReader.tidy(text) : '';
    this.buffer = join(this.buffer, text);
  }

  /** Closes the text gathered so far as one block */
  flush(ctx: Context): void {
    const body = PageReader.tidy(this.buffer);
    this.buffer = '';
    const refs = this.refs;
    this.refs = [];
    const recent = this.recent.splice(0);
    if (!body) return;
    if (!/[\p{L}\d$]/u.test(body)) {
      // A full stop left over after a display or a picture, or a row of dashes
      const last = this.pieces[this.pieces.length - 1];
      if (/^[.,;:!?)\]”]+$/.test(body) && last?.unit === this.unit && last.block.kind === 'prose' && !/[.!?:;,]$/.test(last.block.text)) last.block.text += body;
      else recent.forEach((leaf) => this.roles.set(leaf, 'page decoration'));
      return;
    }
    let text = body;
    const title = this.runIn && !this.prefix && body.startsWith(this.runIn) ? body.match(/^[^$]{3,80}/)?.[0].slice(0, this.runIn.length + 1).match(/^\p{Lu}.*?[.:?]$|^\p{Lu}.*[.:?](?=\s$)/u)?.[0] : undefined;
    this.runIn = '';
    if (title && body.slice(title.length).trim().length > 20) {
      this.push({ kind: 'heading', page: 1, text: title, level: 4 }, ctx);
      text = body.slice(title.length);
    }
    this.push({ kind: 'prose', page: 1, text: (this.prefix + text).trim() }, ctx, refs);
    this.prefix = '';
  }

  /** Some authors write the word at the start of their text too, which already has it as its title */
  private dropSecondAbstract(): void {
    const own = /^abstract(?:\s*[.:—–-]+\s*|\s+(?=\p{Lu})|$)/iu;
    const at = this.pieces.map((p) => p.block.kind === 'heading' && /^abstract$/i.test(p.block.text)).lastIndexOf(true);
    const next = at < 0 ? undefined : this.pieces[at + 1];
    if (!next || !own.test(next.block.text)) return;
    next.block.text = next.block.text.replace(own, '');
    if (!next.block.text) this.pieces.splice(at + 1, 1);
  }

  /** A display is next: "Theorem 2." or "1." must not be lost if no words came first */
  private flushPrefix(ctx: Context): void {
    this.flush(ctx);
    if (/[\p{L}\d]/u.test(this.prefix)) this.push({ kind: 'prose', page: 1, text: this.prefix.trim() }, ctx, []);
    this.prefix = '';
  }

  push(block: ReadingBlock, ctx: Context, refs: string[] = []): void {
    if (ctx.back) block.isBackMatter = true;
    this.pieces.push({ block, unit: this.unit, refs });
  }

  private endUnit(ctx: Context): void {
    this.flush(ctx);
    for (const n of ctx.notes.splice(0)) this.push(n, ctx);
    this.unit++;
  }

  *flow(parent: Node, ctx: Context): Steps<void> {
    for (const n of kids(parent)) yield* this.visit(n, ctx);
  }

  *visit(n: Node, ctx: Context): Steps<void> {
    if (n.nodeType === TEXT) {
      this.add(n, ctx);
      return;
    }
    if (n.nodeType !== ELEMENT || isInvisible(n)) return;
    const t = tag(n);

    if (has(n, 'ltx_bibliography')) return this.leave(n, 'references', ctx);
    if (has(n, 'ltx_index', 'ltx_glossary')) return this.leave(n, 'index', ctx);
    if (t === 'nav' || has(n, 'ltx_TOC')) return this.leave(n, 'table of contents', ctx);
    if (has(n, 'ltx_pagination', 'ltx_rule')) return this.mark(n, 'page decoration');
    if (has(n, 'ltx_page_logo', 'ltx_page_header', 'ltx_page_footer', 'ltx_page_navbar') || ['button', 'footer', 'header'].includes(t)) return this.leave(n, 'page decoration', ctx);
    if (has(n, 'ltx_dates', 'ltx_keywords', 'ltx_classification', 'ltx_pubnotes')) return this.leave(n, 'dates and keywords', ctx);
    if (has(n, 'ltx_authors')) {
      this.flush(ctx);
      return this.readAuthors(n);
    }
    if (isNote(n) && has(parentOf(n), 'ltx_document') && !has(n, 'ltx_role_footnote', 'ltx_role_footnotetext', 'ltx_role_thanks')) return this.leave(n, FRONT, ctx);
    if (isEquation(n)) {
      this.flushPrefix(ctx);
      return this.readEquation(n, ctx);
    }
    if (isFloat(n)) return yield* this.readFloat(n, ctx);
    if (isTabular(n)) return yield* this.readTabular(n, ctx);
    if (isListing(n)) return this.readListing(n, ctx);
    if (has(n, 'ltx_title') || /^h[1-6]$/.test(t)) return this.readTitle(n, ctx);
    if (t === 'li' || t === 'dt' || t === 'dd' || has(n, 'ltx_item')) return yield* this.readItem(n, ctx);

    if (has(n, 'ltx_abstract')) {
      yield* this.flow(n, ctx);
      this.endUnit(ctx);
      this.dropSecondAbstract();
      for (const note of this.thanks.splice(0)) this.push(note, ctx);
      this.unit++;
      return;
    }
    if (t === 'section' || has(n, 'ltx_section', 'ltx_appendix', 'ltx_acknowledgements')) {
      this.endUnit(ctx);
      const title = find(n, (k) => has(k, 'ltx_title'))[0];
      const name = title && parentOf(title) === n ? (title.textContent || '').replace(/\s+/g, ' ').trim() : '';
      const inner = { ...ctx, back: ctx.back || has(n, 'ltx_acknowledgements') || BACK_MATTER.test(name) };
      yield* this.flow(n, inner);
      this.endUnit(inner);
      return;
    }
    if (has(n, 'ltx_para')) {
      yield;
      // The notes of a paragraph follow it, also when a displayed equation cuts it in two
      this.endUnit(ctx);
      yield* this.flow(n, ctx);
      this.endUnit(ctx);
      return;
    }
    if (isPlainBlock(n)) {
      if (!(n.textContent || '').trim()) return;
      this.flush(ctx);
      yield* this.flow(n, ctx);
      this.flush(ctx);
      return;
    }
    // Inline text, unless a display hides inside it (a theorem's italics around its equations)
    if (!isMath(n) && !isNote(n) && find(n, (k) => isNote(k) || BREAKS_TEXT(k)).some((k) => !isNote(k))) yield* this.flow(n, ctx);
    else this.add(n, ctx);
  }

  private leave(n: Node, role: string, ctx: Context): void {
    this.flush(ctx);
    this.mark(n, role);
  }

  private readTitle(n: Node, ctx: Context): void {
    this.flush(ctx);
    // Some authors type the number that LaTeX sets as well: "2.1 2.1. Force field"
    const text = PageReader.tidy(this.inline(n, ctx.notes)).replace(/^(\d+(?:\.\d+)*|[A-Z](?:\.\d+)*|[IVX]+)\.? \1\.?(?= )/, '$1');
    if (!text) return;
    if (has(n, 'ltx_title_document')) {
      this.title = this.title ? `${this.title} ${text}` : text;
      leaves(n, (l) => this.roles.get(l) === READ && this.roles.set(l, FRONT));
      this.thanks.push(...ctx.notes.splice(0));
      return;
    }
    if (RUNIN.some((c) => has(n, c))) {
      this.prefix += /[.:!?]$/.test(text) ? `${text} ` : `${text}. `;
      return;
    }
    const kind = [...classes(n)].map((c) => c.replace('ltx_title_', '')).find((c) => c in HEADING_LEVEL);
    const byTag = Math.max(1, Number(tag(n).match(/^h([1-6])$/)?.[1] ?? 2) - 1);
    this.push({ kind: 'heading', page: 1, text, level: kind ? HEADING_LEVEL[kind] : byTag }, ctx);
    this.unit++;
  }

  private *readItem(n: Node, ctx: Context): Steps<void> {
    this.endUnit(ctx);
    const mark = kids(n).find((k) => has(k, 'ltx_tag'));
    const inList = tag(n) !== 'dd';
    let label = mark ? PageReader.tidy(this.inline(mark, ctx.notes)) : '';
    if (!/[\p{L}\d]/u.test(label.replace(/\\[a-zA-Z]+/g, ''))) label = inList ? '•' : '';
    if (label) this.prefix += `${label} `;
    for (const k of kids(n)) if (k !== mark) yield* this.visit(k, ctx);
    // A term waits for its description
    if (tag(n) === 'dt') this.flush(ctx);
    else {
      this.endUnit(ctx);
      this.flushPrefix(ctx);
    }
  }

  private *readTabular(n: Node, ctx: Context): Steps<void> {
    const rows = find(n, (k) => has(k, 'ltx_tr') || tag(k) === 'tr');
    const cells = rows.map((r) => kids(r).filter((c) => has(c, 'ltx_td', 'ltx_th') || ['td', 'th'].includes(tag(c))));
    // A table with one column is a box around ordinary paragraphs
    if (cells.every((c) => c.length <= 1) && countWords(n.textContent || '') >= 12) {
      for (const c of cells.flat()) {
        this.flush(ctx);
        yield* this.flow(c, ctx);
        this.flush(ctx);
      }
      return;
    }
    // Without a caption nobody would find the picture, so a table of sentences is read cell by cell
    const full = cells.flat().filter((c) => (c.textContent || '').trim());
    if (countWords(n.textContent || '') >= 8 * full.length) {
      for (const c of full) {
        this.flush(ctx);
        yield* this.flow(c, ctx);
        this.flush(ctx);
      }
      return;
    }
    this.flush(ctx);
    this.mark(n, FLOATS);
  }

  private readListing(n: Node, ctx: Context): void {
    const text = n.textContent || '';
    const letters = countWords(text.replace(/[^\p{L}\s'’.,?-]/gu, '§').replace(/\S*§\S*/g, ' '));
    // Prompts and quoted answers are often set as verbatim text, and they are sentences
    if (tag(n) === 'pre' && letters > 0.75 * countWords(text) && letters > 20) {
      this.flush(ctx);
      this.buffer += this.inline(n, ctx.notes).replace(/\\\s*\n/g, ' ');
      this.flush(ctx);
      return;
    }
    this.flush(ctx);
    this.mark(n, CODE);
  }

  private readAuthors(n: Node): void {
    const notes: ReadingBlock[] = [];
    const sentence = (text: string) => countWords(text) >= 2 && !(/@|https?:/.test(text) && countWords(text) < 8);
    find(n, (k) => has(k, 'ltx_role_thanks', 'ltx_role_note') && (isNote(k) || has(k, 'ltx_contact'))).forEach((k) => {
      if (isNote(k)) return this.note(k, notes);
      const text = PageReader.tidy(kids(k).filter((c) => !has(c, 'ltx_contact_name')).map((c) => this.inline(c, notes)).join(''));
      if (sentence(text)) notes.push({ kind: 'footnote', page: 1, text });
      else leaves(k, (l) => this.roles.set(l, FRONT));
    });
    for (const p of find(n, (k) => has(k, 'ltx_personname'))) {
      const lines: Node[][] = [[]];
      const split = (e: Node): void => {
        for (const k of kids(e)) {
          if (tag(k) === 'br') lines.push([]);
          else if (isNote(k) || tag(k) === 'sup') continue;
          else if (isMath(k)) continue;
          else if (k.nodeType === ELEMENT && find(k, (b) => tag(b) === 'br').length) split(k);
          else lines[lines.length - 1].push(k);
        }
      };
      split(p);
      lines.forEach((line, i) => {
        const text = PageReader.tidy(line.map((k) => this.inline(k, notes, [], FRONT)).join('')).replace(/[∗†‡*§¶]/g, '').replace(/^[\s,;&]+|[\s,;&]+$|^and\s+/g, '');
        if (i === 0) {
          const name = text.replace(EMAIL, '').replace(/[\s,;]+$/, '');
          if (name && !/@/.test(name) && !(this.authors.length && INSTITUTION.test(name))) this.authors.push(name);
        } else if (countWords(text) >= 12 && /^[A-Z].*\b(is|are|was|were|has|have)\b/.test(text)) {
          line.forEach((k) => leaves(k, (l) => this.roles.set(l, READ)));
          notes.push({ kind: 'footnote', page: 1, text });
        }
      });
    }
    this.thanks.push(...notes);
    this.mark(n, FRONT);
  }

  private *readFloat(n: Node, ctx: Context): Steps<void> {
    const captions = find(n, (k) => has(k, 'ltx_caption') || tag(k) === 'figcaption');
    if (!captions.length) {
      // Not a figure but a framed text that was allowed to float
      if (find(n, (k) => has(k, 'ltx_p') || isTabular(k)).some((k) => !isTabular(k) && countWords(k.textContent || '') >= 12)) {
        this.flush(ctx);
        yield* this.flow(n, ctx);
        this.flush(ctx);
        return;
      }
      // Text may continue after a small picture set in the middle of a sentence
      this.mark(n, FLOATS);
      return;
    }
    yield;
    const at = this.pieces.length;
    const notes: ReadingBlock[] = [];
    const refs: string[] = [];
    const read = captions.map((c) => {
      const text = PageReader.tidy(this.inline(c, notes, refs));
      let owner: Node | null = c;
      while (owner && owner !== n && !isFloat(owner)) owner = parentOf(owner);
      return { text, owner: owner || n, number: text.match(NUMBERED_FLOAT) };
    });
    // The cells are read before their words are marked, and a note inside one stays there
    const textOf = (cell: Node) => plainCell(PageReader.tidy(cellText(cell, (k) => this.inline(k, [], [], FLOATS))));
    const grids = find(n, isTabular).filter(isGrid);
    this.mark(n, FLOATS);
    const mains = read.filter((c) => c.number);
    if (!mains.length) mains.push(read.find((c) => c.owner === n) ?? read[read.length - 1]);
    const within = (k: Node, owner: Node) => {
      for (let e: Node | null = k; e; e = parentOf(e)) if (e === owner) return true;
      return false;
    };
    for (const main of mains) {
      const inside = (c: (typeof read)[number]) => mains.length === 1 || within(c.owner, main.owner);
      const parts = read.filter((c) => !mains.includes(c) && c.text && inside(c)).map((c) => c.text);
      const word = main.number?.[1].replace(/^fig\.?$/i, 'Figure').replace(/^tab\.?$/i, 'Table').replace(/^./, (c) => c.toUpperCase()) ?? '';
      const isTable = word ? /table/i.test(word) : has(main.owner, 'ltx_table');
      const text = [main.text, ...parts].filter(Boolean).join(' ');
      if (!text) continue;
      const block: ReadingBlock = { kind: isTable ? 'table' : 'figure', page: 1, text };
      if (main.number) block.label = `${/^[A-Z]+$/.test(word) ? word[0] + word.slice(1).toLowerCase() : word} ${main.number[2]}`;
      // Some tables are printed under the name of a figure
      if (isTable || !find(main.owner, isPicture).length) {
        const near = grids.filter((g) => within(g, main.owner));
        const sharing = mains.filter((m) => m.owner === main.owner);
        // Two captions in one float: the grids belong to them in turn, or nobody knows to which
        const own = mains.length === 1 ? grids : sharing.length === 1 ? near : near.length === sharing.length ? [near[sharing.indexOf(main)]] : [];
        const nameOf = (g: Node) => read.find((c) => c !== main && c.owner !== n && within(g, c.owner))?.text ?? '';
        block.htmlTable = readHtmlTable(own.map((grid) => ({ grid, name: nameOf(grid) })), textOf);
      }
      if (ctx.back) block.isBackMatter = true;
      this.floats.push({ block, id: attr(main.owner, 'id') || attr(n, 'id'), at });
    }
    ctx.notes.push(...notes);
  }

  /** Puts each figure after the paragraph that first mentions it, or else leaves it where it stood */
  private placeFloats(): Piece[] {
    // A wrapped figure cuts its paragraph in two
    for (const at of [...new Set(this.floats.map((f) => f.at))].sort((a, b) => b - a)) {
      const [a, b] = [this.pieces[at - 1], this.pieces[at]];
      if (a?.block.kind !== 'prose' || b?.block.kind !== 'prose' || /[.!?:;”"]\s*$/.test(a.block.text) || !/^\p{Ll}/u.test(b.block.text)) continue;
      a.block.text += ` ${b.block.text}`;
      a.refs.push(...b.refs);
      for (let i = at + 1; i < this.pieces.length && this.pieces[i].unit === b.unit; i++) this.pieces[i].unit = a.unit;
      this.pieces.splice(at, 1);
      for (const f of this.floats) if (f.at > at) f.at--;
    }
    const linked = new Map<string, number>();
    const named = new Map<string, number>();
    this.pieces.forEach((p, i) => {
      if (p.block.kind !== 'prose') return;
      for (const r of p.refs) {
        // "S3.F2.sf1" is a part of "S3.F2"
        for (let id = r; id; id = id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : '') if (!linked.has(id)) linked.set(id, i);
      }
      for (const m of p.block.text.matchAll(/\b(Fig(?:ure)?|Table|Tab|Algorithm|Listing|Scheme|Chart)s?\.?\s*((?:[A-Z]\.?)?\d+(?:\.\d+)*)/gi)) {
        const key = `${m[1].toLowerCase().slice(0, 3)} ${m[2]}`;
        if (!named.has(key)) named.set(key, i);
      }
    });
    const after = new Map<number, Piece[]>();
    for (const f of this.floats) {
      const label = f.block.label?.match(/^(\S{3}).* (\S+)$/);
      const mention = (f.id ? linked.get(f.id) : undefined) ?? (label ? named.get(`${label[1].toLowerCase()} ${label[2]}`) : undefined);
      let i = mention ?? f.at - 1;
      while (i >= 0 && i + 1 < this.pieces.length && this.pieces[i + 1].unit === this.pieces[i].unit) i++;
      after.set(i, [...(after.get(i) ?? []), { block: f.block, unit: -1, refs: [] }]);
    }
    const out = [...(after.get(-1) ?? [])];
    this.pieces.forEach((p, i) => out.push(p, ...(after.get(i) ?? [])));
    return out;
  }

  private readEquation(n: Node, ctx: Context): void {
    const numbers = (e: Node) => find(e, (k) => has(k, 'ltx_tag_equation', 'ltx_tag_equationgroup'));
    const number = (e: Node | undefined) => (e ? PageReader.tidy(this.inline(e, [], [], EQUATIONS)).replace(/[$()\s]/g, '') : '');
    const content = (e: Node): string => {
      if (isMath(e)) return texOf(e);
      if (e.nodeType === TEXT) return (e.textContent || '').trim() ? `\\text{${(e.textContent || '').replace(/\s+/g, ' ').replace(/[$%#&_{}\\^~]/g, ' ')}}` : '';
      if (e.nodeType !== ELEMENT || isInvisible(e) || has(e, 'ltx_tag', 'ltx_ERROR', 'ltx_rule') || isPicture(e)) return '';
      if (isNote(e)) {
        this.note(e, ctx.notes);
        return '';
      }
      return kids(e).map(content).filter(Boolean).join(' ');
    };

    interface Row { cells: string[]; number: string; span: number; follows: boolean }
    const trs = isMath(n) ? [] : find(n, (k) => tag(k) === 'tr');
    const rows: Row[] = [];
    for (const tr of trs.length ? trs : [n]) {
      const label = isMath(n) ? undefined : numbers(tr)[0];
      const all = trs.length ? kids(tr).filter((c) => tag(c) === 'td' || tag(c) === 'th') : [tr];
      const isNumberCell = (c: Node) => has(c, 'ltx_eqn_eqno');
      const cells = all.filter((c) => !isNumberCell(c) && !has(c, 'ltx_eqn_center_padleft', 'ltx_eqn_center_padright')).map(content);
      const first = cells.findIndex(Boolean);
      const span = Number(attr(all.find(isNumberCell) ?? tr, 'rowspan')) || 1;
      if (first < 0 && !label) {
        // The number of a group can stand in a row of its own
        continue;
      }
      while (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
      const previous = rows[rows.length - 1]?.cells.join(' ') ?? '';
      const opens = /^(?:\{\s*\}|\\(?:quad|qquad|,|;|:|!|hskip[\d.]+\s*\w+|hspace\{[^}]*\})|\s)*(?:=|\+|-|<|>|\\(?:leq?|geq?|l?eqslant|geqslant|ll|gg|approx|sim|simeq|equiv|cong|propto|to|in|subset|subseteq|times|cdot|pm|mp|cup|cap|wedge|vee|lesssim|gtrsim|implies|iff|Longrightarrow|longrightarrow|Longleftrightarrow|therefore|Rightarrow|rightarrow|Leftrightarrow|coloneqq|stackrel|overset|underset|otimes|oplus|neq?)(?![a-zA-Z]))/;
      const hangs = /(?:=|\+|-|\\(?:times|cdot|leq?|geq?|approx))\s*$/;
      const depth = (previous.match(/\\left(?![a-z])|[([]/g) || []).length - (previous.match(/\\right(?![a-z])|[)\]]/g) || []).length;
      rows.push({ cells, number: number(label), span, follows: rows.length > 0 && (first > 0 || opens.test(cells.join(' ')) || hangs.test(previous) || depth > 0) });
    }

    // One block for each number. Rows without one belong to the derivation they continue.
    const groups: { rows: Row[]; number: string }[] = [];
    const whole = numbers(n);
    if (!isMath(n) && whole.length === 1 && classes(n).has('ltx_equation')) groups.push({ rows, number: number(whole[0]) });
    else {
      let open: Row[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const last = groups[groups.length - 1];
        if (row.number && row.span > 1) {
          if (open.length) groups.push({ rows: open, number: '' });
          open = [];
          groups.push({ rows: rows.slice(i, i + row.span), number: row.number });
          i += row.span - 1;
        } else if (row.number) {
          if (open.length && row.follows) groups.push({ rows: [...open, row], number: row.number });
          else {
            if (open.length) groups.push({ rows: open, number: '' });
            groups.push({ rows: [row], number: row.number });
          }
          open = [];
        } else if (!open.length && last?.number && row.follows) last.rows.push(row);
        else open.push(row);
      }
      if (open.length) groups.push({ rows: open, number: '' });
    }

    for (const g of groups) {
      const lines = g.rows.map((r) => r.cells).filter((c) => c.some(Boolean));
      const wide = Math.max(0, ...lines.map((c) => c.length));
      let tex = lines[0]?.filter(Boolean).join(' ') ?? '';
      if (lines.length > 1) {
        const body = lines.map((c) => (wide === 1 ? `&${c[0]}` : c.join('&').replace(/^\[/, '{}[')));
        tex = `\\begin{aligned}${body.join('\\\\ ')}\\end{aligned}`;
      }
      const block: ReadingBlock = { kind: 'equation', page: 1, text: tex, label: g.number ? `Equation (${g.number})` : 'Equation' };
      if (tex) block.tex = tex;
      if (tex || g.number) this.push(block, ctx);
    }
    find(n, (k) => has(k, 'ltx_ERROR')).forEach((e) => this.mark(e, 'conversion errors'));
    this.mark(n, EQUATIONS);
  }

  *read(article: Node): Steps<ReadingBlock[]> {
    const ctx: Context = { back: false, notes: [] };
    const top = kids(article);
    const title = top.findIndex((k) => has(k, 'ltx_title_document'));
    const lead = top.slice(0, Math.max(0, title)).filter((k) => has(k, 'ltx_para', 'ltx_logical-block'));
    // A permission notice or a report number above the title
    if (lead.reduce((s, k) => s + countWords(k.textContent || ''), 0) < 80) lead.forEach((k) => this.mark(k, 'notices above the title'));
    else lead.length = 0;
    for (const k of top) {
      if (lead.includes(k)) continue;
      // Lists of a collaboration's members follow the references
      if (has(k, 'ltx_bibliography')) ctx.back = true;
      yield* this.visit(k, has(k, 'ltx_section', 'ltx_appendix') ? { ...ctx, back: false } : ctx);
    }
    this.endUnit(ctx);
    if (this.thanks.length) {
      // No abstract: after the first paragraph
      const i = this.pieces.findIndex((p) => p.block.kind === 'prose') + 1;
      let end = i;
      while (i && end < this.pieces.length && this.pieces[end].unit === this.pieces[i - 1].unit) end++;
      this.pieces.splice(end, 0, ...this.thanks.splice(0).map((block) => ({ block, unit: -2, refs: [] })));
      for (const f of this.floats) if (f.at >= end) f.at += 1;
    }
    return this.placeFloats().map((p) => p.block);
  }
}

/**
 * The words that `parseArxivHtml` left inside tables, code and pictures. Kept beside the document,
 * not in it, because only `htmlLooksComplete` needs them and the document is stored.
 */
const setAside = new WeakMap<ReadingDocument, string>();

const parentOf = (n: Node): Node => n.parentNode as Node;

/** Reads arXiv's HTML. `parse` is only needed where the browser's DOMParser is missing. */
export const parseArxivHtml = (html: string, parse?: (html: string) => Document): HtmlDocument => allAtOnce(arxivHtmlSteps(html, parse));

/** An entry without the links that arXiv's page adds: "External Links: Document, Link Cited by: §1, §4.2." */
const tidyReference = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:External Links|Cited by):.*$/, '')
    .replace(/\bNote: /g, '')
    .replace(/,? (?:Vol|No|pp)\. ?(?=,)/g, '')
    .replace(/(?<!\.)\.\.(?=\s|$)/g, '.');

export function* arxivHtmlSteps(html: string, parse?: (html: string) => Document): Steps<HtmlDocument> {
  const doc = parse ? parse(html) : new DOMParser().parseFromString(html, 'text/html');
  yield;
  const root = doc.documentElement as Node;
  const article = find(root, (n) => has(n, 'ltx_document'))[0];
  if (!article) {
    return { title: '', authors: '', blocks: [], references: [], audit: { totalWords: 0, leftOut: {}, unaccounted: 0 } };
  }
  const reader = new PageReader();
  const blocks = yield* reader.read(article);
  if (!reader.title) {
    // Then the title, the names and the addresses are set as text above the abstract
    const abstract = blocks.slice(0, 20).findIndex((b) => b.kind === 'heading' && /^abstract\b/i.test(b.text));
    const start = abstract > 0 ? abstract : blocks.slice(0, 20).findIndex((b) => b.kind === 'heading' || countWords(b.text) > 45);
    if (start > 0 && blocks.slice(0, start).every((b) => b.kind === 'prose')) blocks.splice(0, start);
  }
  yield;
  const audit: HtmlDocument['audit'] = { totalWords: 0, leftOut: {}, unaccounted: 0 };
  const aside: string[] = [];
  leaves(article, (leaf) => {
    // A formula counts as one word
    const words = isMath(leaf) ? 1 : countWords(leaf.textContent || '');
    if (!words) return;
    const role = reader.roles.get(leaf);
    audit.totalWords += words;
    if (!role) audit.unaccounted += words;
    else if (role !== READ) audit.leftOut[role] = (audit.leftOut[role] || 0) + words;
    if (role && role !== READ && role !== 'references' && !isMath(leaf)) aside.push(leaf.textContent || '');
  });
  yield;
  const references = find(article, (n) => has(n, 'ltx_bibitem'))
    .map((n) => {
      // "Adamo et al. (2024)" stands before the names of the entry itself
      const key = kids(n).find((k) => has(k, 'ltx_bib_author-year'))?.textContent ?? '';
      const text = (n.textContent || '').replace(key, '');
      // Some entries have their year nowhere else
      const year = key.match(/\(((?:1[89]|20)\d\d[a-z]?)\)/)?.[1];
      const names = find(n, (k) => has(k, 'ltx_bib_author'))[0]?.textContent;
      return tidyReference(year && names && !text.includes(year.slice(0, 4)) ? text.replace(names, () => `${names} (${year})`) : text);
    })
    .map((text) => text.replace(/^(\[[^\]]*\])\s*/, '$1 ').trim())
    .filter(Boolean);
  const pageTitle = find(root, (n) => tag(n) === 'title')[0]?.textContent?.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim() ?? '';
  // A page without a title element is named after its first section
  const isSection = (name: string) => blocks.some((b) => b.kind === 'heading' && b.text.replace(/[^\p{L}]/gu, '') === name.replace(/[^\p{L}]/gu, ''));
  const result: HtmlDocument = { title: reader.title || (isSection(pageTitle) ? '' : pageTitle), authors: tidyNames(reader.authors.flatMap((a) => a.split(','))).join(', '), blocks, references, audit };
  setAside.set(result, aside.join(' '));
  return result;
}

/* ------------------------------------------------------------------ comparing with the PDF */

/** Letters only, hyphens closed up, so that line breaks and ligatures in the PDF don't matter */
function plainWords(text: string): string[] {
  return (
    text
      // "(Lucy 1968; Jiang et al. 2009)" in the PDF can be "[29, 19]" on the web page
      .replace(/\([^()]*\b(?:1[89]|20)\d\d[a-z]?\b[^()]*\)/g, ' ')
      .replace(/\$[^$]*\$/g, ' ')
      .replace(/https?:\S+/g, ' ')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/(\p{L})[-‐‑–]\s?(?=\p{L})/gu, '$1')
      .match(/\p{L}{2,}/gu) || []
  );
}

/** Is the HTML the whole paper? LaTeXML can stop early or drop what a package made. */
export function htmlLooksComplete(html: HtmlDocument, pdf: ReadingDocument): { ok: boolean; coverage: number } {
  const have = new Map<string, number>();
  let htmlWords = 0;
  const runs = new Set<string>();
  for (const b of html.blocks) {
    const text = plainWords(b.text);
    for (let i = 2; i < text.length; i++) runs.add(`${text[i - 2]} ${text[i - 1]} ${text[i]}`);
    for (const w of plainWords(b.kind === 'equation' ? b.text.replace(/\\[a-zA-Z]+/g, ' ') : b.text)) {
      have.set(w, (have.get(w) || 0) + 1);
      htmlWords++;
    }
  }
  // The PDF reader sometimes takes a table of sentences or a code listing for prose. Those words
  // are on the HTML page, only shown as a picture, so they say nothing about completeness.
  const pictured = new Map<string, number>();
  for (const w of plainWords(setAside.get(html) || '')) pictured.set(w, (pictured.get(w) || 0) + 1);
  // "HenceT" and "thenx": some PDFs have no space between a word and the formula after it
  const vocabulary = new Set(have.keys());
  const isGlued = (w: string) => {
    for (let i = 2; i < w.length; i++) if (vocabulary.has(w.slice(0, i)) && (w.length - i < 4 || vocabulary.has(w.slice(i)))) return true;
    return false;
  };
  let total = 0;
  let found = 0;
  let inPictures = 0;
  for (const b of pdf.blocks) {
    if (b.isBackMatter || (b.kind !== 'prose' && b.kind !== 'heading')) continue;
    const words = plainWords(b.text);
    // Text that a PDF prints twice, one over the other, is on the web page once
    const isKnown = words.length > 12 && words.filter((w, i) => i > 1 && runs.has(`${words[i - 2]} ${words[i - 1]} ${w}`)).length > (words.length - 2) * 0.55;
    for (const w of words) {
      total++;
      const left = have.get(w) || 0;
      if (left || isKnown) {
        found++;
        if (left) have.set(w, left - 1);
      } else if (pictured.get(w)) {
        inPictures++;
        pictured.set(w, (pictured.get(w) as number) - 1);
      } else if (!vocabulary.has(w) && isGlued(w)) found++;
    }
  }
  // A scanned PDF has no words to compare with
  const coverage = total < 50 ? (htmlWords > 300 ? 1 : 0) : found / Math.max(1, total - inPictures);
  const equations = html.blocks.filter((b) => b.kind === 'equation');
  const empty = equations.filter((b) => !b.tex).length;
  const errors = (html.audit.leftOut['conversion errors'] || 0) / Math.max(1, html.audit.totalWords);
  const ok = coverage >= 0.97 && inPictures <= total * 0.4 && empty <= Math.max(1, equations.length * 0.1) && errors < 0.01 && html.audit.unaccounted <= html.audit.totalWords * 0.005;
  return { ok, coverage };
}

/** The longest run of pairs whose second numbers rise (pairs come sorted by their first) */
function risingRun(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [];
  const before = new Array<number>(pairs.length).fill(-1);
  pairs.forEach(([, v], i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo) before[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out: [number, number][] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = before[i]) out.push(pairs[i]);
  return out.reverse();
}

const SHINGLE = 4;

interface Stream {
  words: string[];
  /** Index of the block each word comes from */
  block: number[];
}

function stream(doc: ReadingDocument, kinds: string[]): Stream {
  const s: Stream = { words: [], block: [] };
  doc.blocks.forEach((b, i) => {
    if (!kinds.includes(b.kind)) return;
    for (const w of plainWords(b.text)) {
      s.words.push(w);
      s.block.push(i);
    }
  });
  return s;
}

/** Word runs that occur exactly once, with where they start */
function uniqueShingles(s: Stream): Map<string, number> {
  const at = new Map<string, number>();
  for (let i = 0; i + SHINGLE <= s.words.length; i++) {
    const key = s.words.slice(i, i + SHINGLE).join(' ');
    at.set(key, at.has(key) ? -1 : i);
  }
  return at;
}

/** Pairs of block indexes [html, pdf] that share a unique run of words */
function matchStreams(a: Stream, b: Stream, inOrder: boolean): [number, number][] {
  const inB = uniqueShingles(b);
  const pairs: [number, number][] = [];
  for (const [key, i] of uniqueShingles(a)) {
    const j = inB.get(key);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  pairs.sort((p, q) => p[0] - q[0]);
  return (inOrder ? risingRun(pairs) : pairs).map(([i, j]) => [a.block[i], b.block[j]]);
}

/** Gives every block of the HTML its page, and pictures their place on it, from the PDF's result */
export function assignPages(html: ReadingDocument, pdf: ReadingDocument): ReadingDocument {
  const blocks = html.blocks.map((b) => ({ ...b }));
  const first = new Map<number, number>();
  const last = new Map<number, number>();
  for (const [h, p] of matchStreams(stream(html, ['prose', 'heading']), stream(pdf, ['prose', 'heading']), true)) {
    if (!first.has(h)) first.set(h, p);
    last.set(h, p);
  }
  const shifts = new Set<number>();
  for (const [h, p] of matchStreams(stream(html, ['footnote']), stream(pdf, ['footnote', 'prose']), false)) {
    if (first.has(h)) continue;
    first.set(h, p);
    const printed = pdf.blocks[p].kind === 'footnote' ? pdf.blocks[p].label : undefined;
    if (!printed) continue;
    if (/^\d+$/.test(printed) && /^\d+$/.test(blocks[h].label || '')) shifts.add(Number(printed) - Number(blocks[h].label));
    else blocks[h].label = printed;
  }
  // LaTeXML counts the footnotes itself and can start from another number than the printed page
  if (shifts.size === 1) {
    const [shift] = shifts;
    for (const b of blocks) if (b.kind === 'footnote' && /^\d+$/.test(b.label || '')) b.label = String(Number(b.label) + shift);
  }

  const known = new Set<number>();
  const place = (b: ReadingBlock, i: number, from: ReadingBlock, box = true) => {
    b.page = from.page;
    if (box && from.box) b.box = from.box;
    known.add(i);
  };
  for (const [h, p] of first) place(blocks[h], h, pdf.blocks[p], false);

  const taken = new Set<number>();
  for (const [h, p] of pairFloats(blocks, pdf.blocks)) {
    place(blocks[h], h, pdf.blocks[p]);
    taken.add(p);
  }

  // Equations by number
  const labelled = new Map<string, number>();
  pdf.blocks.forEach((b, i) => {
    if (b.kind !== 'equation' || !/\d|[IVX]+$/.test(b.label || '')) return;
    labelled.set(b.label as string, labelled.has(b.label as string) ? -1 : i);
  });
  const seen = new Map<string, number>();
  blocks.forEach((b) => b.kind === 'equation' && b.label && seen.set(b.label, (seen.get(b.label) || 0) + 1));
  blocks.forEach((b, i) => {
    if (b.kind !== 'equation' || !b.label || seen.get(b.label) !== 1) return;
    const p = labelled.get(b.label);
    if (p === undefined || p < 0) return;
    place(b, i, pdf.blocks[p]);
    taken.add(p);
  });

  // The other equations by order, between the paragraphs around them
  const anchors = [...last.keys()].sort((a, b) => a - b);
  for (let a = -1; a < anchors.length; a++) {
    const from = a < 0 ? -1 : anchors[a];
    const to = a + 1 < anchors.length ? anchors[a + 1] : blocks.length;
    const open: number[] = [];
    for (let i = from + 1; i < to; i++) if (blocks[i].kind === 'equation' && !known.has(i)) open.push(i);
    if (!open.length) continue;
    const start = from < 0 ? -1 : (last.get(from) as number);
    const end = to < blocks.length ? (first.get(to) as number) : pdf.blocks.length;
    const free: number[] = [];
    for (let p = start + 1; p < end; p++) if (pdf.blocks[p].kind === 'equation' && !taken.has(p)) free.push(p);
    const agrees = (h: number, p: number) => {
      const n = pdf.blocks[p].label?.match(/\(.*\)/)?.[0];
      return !n || n === blocks[h].label?.match(/\(.*\)/)?.[0];
    };
    if (free.length === open.length && open.every((h, k) => agrees(h, free[k]))) {
      open.forEach((h, k) => {
        place(blocks[h], h, pdf.blocks[free[k]]);
        taken.add(free[k]);
      });
    } else if (open.length === 1 && free.length > 1 && free.every((p) => pdf.blocks[p].box && pdf.blocks[p].page === pdf.blocks[free[0]].page && agrees(open[0], p))) {
      // The PDF reader saw one tall equation as several
      const boxes = free.map((p) => pdf.blocks[p].box as number[]);
      const x = Math.min(...boxes.map((b) => b[0]));
      const y = Math.min(...boxes.map((b) => b[1]));
      const right = Math.max(...boxes.map((b) => b[0] + b[2]));
      const bottom = Math.max(...boxes.map((b) => b[1] + b[3]));
      place(blocks[open[0]], open[0], { ...pdf.blocks[free[0]], box: [x, y, right - x, bottom - y] });
      free.forEach((p) => taken.add(p));
    }
  }

  // Whatever is left stands on the page of the running text before it
  let page = 1;
  blocks.forEach((b, i) => {
    if (!known.has(i)) b.page = page;
    else if (b.kind === 'prose' || b.kind === 'heading') page = b.page;
    else if (b.kind === 'equation') page = Math.max(page, b.page);
  });
  return { ...html, blocks };
}

/* ------------------------------------------------------------------ the arXiv stamp */

const ARXIV_ID = '(\\d{4}\\.\\d{4,5}|[a-z][a-z-]*(?:\\.[A-Z]{2})?\\/\\d{7})(v\\d+)?';

/**
 * The paper's own arXiv id from the stamp on its first page. Ids in the reference list are other
 * papers, so only page 1 counts, and there only rotated text or a line that is itself a stamp.
 */
export function findArxivId(pages: PdfPageText[]): string | null {
  const page = pages.find((p) => p.pageNumber === 1) ?? pages[0];
  if (!page) return null;
  const id = (m: RegExpMatchArray | null) => (m ? m[1].replace(/\.[A-Z]{2}\//, '/') + (m[2] || '') : null);
  const rotated = page.items.filter((i) => i.rotated).map((i) => i.str);
  for (const joined of [rotated.join(''), rotated.join(' ')]) {
    const found = id(joined.replace(/\s+/g, ' ').match(new RegExp(`arXiv:\\s?${ARXIV_ID}`)));
    if (found) return found;
  }
  const rows = new Map<number, typeof page.items>();
  for (const i of page.items) {
    if (i.rotated || !i.str.trim()) continue;
    const y = Math.round(i.y);
    rows.set(y, [...(rows.get(y) ?? []), i]);
  }
  for (const row of rows.values()) {
    const line = row.sort((a, b) => a.x - b.x).map((i) => i.str).join('').replace(/\s+/g, ' ').trim();
    // A stamp has a version, then the subject in brackets or the date
    const m = line.match(new RegExp(`^arXiv:\\s?${ARXIV_ID}\\s*(?:\\[[a-zA-Z.-]+\\]|\\d{1,2} [A-Z][a-z]{2} \\d{4})`));
    if (m?.[2]) return id(m);
  }
  return null;
}
