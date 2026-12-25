/**
 * Turns TeX into the words a researcher would say aloud.
 *
 * It works without an AI key, so every equation whose TeX is known can be spoken.
 * `texToSpeech` never returns TeX syntax: unknown commands are dropped, not spelled out.
 */

import { plainSigns } from './plainSigns.ts';
import { ELEMENTS, sayIsotope } from './elements.ts';
import { isRising } from './ranges.ts';
import { sayTexUnits } from './units.ts';

/** `bold` marks a letter set in bold, which is how most papers write a vector. */
type Node =
  | { t: 'sym'; v: string; bold?: boolean }
  | { t: 'num'; v: string }
  | { t: 'cmd'; v: string; bold?: boolean }
  | { t: 'text'; v: string }
  | { t: 'group'; items: Node[] }
  | { t: 'frac'; a: Node[]; b: Node[]; binom?: boolean }
  | { t: 'sqrt'; a: Node[]; n?: Node[] }
  | { t: 'accent'; v: string; a: Node[] }
  /** `close` is empty when the bracket was never closed. A quantum state has `open` 'ket' or 'bra'. */
  | { t: 'fence'; open: string; close: string; items: Node[] }
  | { t: 'script'; base: Node | null; sub?: Node[]; sup?: Node[] }
  | { t: 'label'; a: Node[] }
  | { t: 'rows'; env: string; rows: Node[][][] }
  | { t: 'break' };

const GREEK: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta',
  θ: 'theta', ϑ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi',
  π: 'pi', ρ: 'rho', ϱ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi',
  ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi',
  Σ: 'Sigma', Υ: 'Upsilon', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega', ℓ: 'ell', ϖ: 'varpi', '∇': 'grad', '∂': 'partial',
};
const GREEK_CMDS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta',
  'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'varpi', 'rho', 'varrho', 'sigma', 'varsigma',
  'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda',
  'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega', 'ell',
]);

/** Relations: spoken form, used as a phrase boundary. */
const RELATIONS: Record<string, string> = {
  '=': 'equals', ':=': 'is defined as', '≔': 'is defined as', coloneqq: 'is defined as',
  triangleq: 'is defined as', '≡': 'is equivalent to', equiv: 'is equivalent to',
  '≈': 'is approximately', approx: 'is approximately', simeq: 'is approximately', '≃': 'is approximately',
  cong: 'is congruent to', '≠': 'is not equal to', neq: 'is not equal to', ne: 'is not equal to',
  '<': 'is less than', lt: 'is less than', '>': 'is greater than', gt: 'is greater than',
  '≤': 'is at most', leq: 'is at most', le: 'is at most', leqslant: 'is at most',
  '≥': 'is at least', geq: 'is at least', ge: 'is at least', geqslant: 'is at least',
  '≪': 'is much less than', ll: 'is much less than', '≫': 'is much greater than', gg: 'is much greater than',
  '≁': 'is not similar to', nsim: 'is not similar to', '∼': 'is drawn from', sim: 'is drawn from',
  '∝': 'is proportional to', propto: 'is proportional to',
  '∈': 'in', in: 'in', '∉': 'not in', notin: 'not in', '⊂': 'a subset of', subset: 'a subset of',
  '⊆': 'a subset of', subseteq: 'a subset of', supset: 'a superset of', '⊃': 'a superset of',
  subsetneq: 'a proper subset of', '⊊': 'a proper subset of', supsetneq: 'a proper superset of', '⊋': 'a proper superset of', nsubseteq: 'not a subset of', '⊈': 'not a subset of', ni: 'contains', '∋': 'contains',
  nmid: 'does not divide', '∤': 'does not divide',
  '→': 'goes to', to: 'goes to', rightarrow: 'goes to', longrightarrow: 'goes to',
  '←': 'is set to', leftarrow: 'is set to', gets: 'is set to', '↦': 'maps to', mapsto: 'maps to', longmapsto: 'maps to', longleftarrow: 'is set to',
  '⇒': 'which implies', Rightarrow: 'which implies', implies: 'which implies', Longrightarrow: 'which implies',
  '⇐': 'is implied by', Leftarrow: 'is implied by', Longleftarrow: 'is implied by', impliedby: 'is implied by',
  rightleftharpoons: 'is in equilibrium with', '⇌': 'is in equilibrium with',
  '⟹': 'which implies', '⇔': 'if and only if', iff: 'if and only if', Leftrightarrow: 'if and only if', Longleftrightarrow: 'if and only if',
  '≻': 'is preferred to', succ: 'is preferred to', '⪰': 'is at least as good as', succeq: 'is at least as good as',
  '≺': 'precedes', prec: 'precedes', '⪯': 'precedes or equals', preceq: 'precedes or equals', '⋠': 'does not precede', npreceq: 'does not precede', perp: 'is independent of', '⊥': 'is independent of',
  lesssim: 'is roughly at most', '≲': 'is roughly at most', gtrsim: 'is roughly at least', '≳': 'is roughly at least',
  '=:': 'which defines', eqqcolon: 'which defines', doteq: 'is defined as', leftrightarrow: 'corresponds to', '↔': 'corresponds to', longleftrightarrow: 'corresponds to',
  supseteq: 'a superset of', '⊇': 'a superset of', '⟶': 'goes to', hookrightarrow: 'goes to', asymp: 'is on the order of', vdash: 'proves', models: 'models',
};
const BINARY: Record<string, string> = {
  '+': 'plus', '±': 'plus or minus', pm: 'plus or minus', mp: 'minus or plus',
  '×': 'times', times: 'times', '·': 'times', '⋅': 'times', cdot: 'times', '∗': 'times', '*': 'times', ast: 'times',
  '∘': 'composed with', circ: 'composed with', '⊙': 'element-wise times', odot: 'element-wise times',
  '⊗': 'tensor', otimes: 'tensor', '⊕': 'direct sum', oplus: 'direct sum', '⊖': 'circled minus', ominus: 'circled minus', '÷': 'divided by', div: 'divided by',
  '∪': 'union', cup: 'union', '∩': 'intersect', cap: 'intersect', setminus: 'without', '∖': 'without',
  '∧': 'and', wedge: 'and', land: 'and', '∨': 'or', vee: 'or', lor: 'or', '/': 'over',
  mod: 'mod', bmod: 'mod', pmod: 'mod',
};
const WORDS: Record<string, string> = {
  infty: 'infinity', '∞': 'infinity', forall: 'for all', '∀': 'for all', exists: 'there exists', '∃': 'there exists',
  emptyset: 'the empty set', varnothing: 'the empty set', '∅': 'the empty set', hbar: 'h bar', '%': 'percent', '°': 'degrees', degree: 'degrees',
  neg: 'not', lnot: 'not', '¬': 'not', Re: 'the real part of', Im: 'the imaginary part of', prime: 'prime', top: 'T', '⊤': 'T',
  therefore: 'therefore', dagger: 'dagger', '#': 'the number of', '&': 'and', '$': 'dollars', bot: 'bottom', checkmark: 'yes',
  ddagger: 'double dagger', '†': 'dagger', '‡': 'double dagger', star: 'star', '⋆': 'star', aleph: 'aleph', angle: 'the angle', triangle: 'triangle', '△': 'triangle', surd: 'the square root of', backslash: 'backslash', '′': 'prime',
  uparrow: 'up arrow', '↑': 'up arrow', downarrow: 'down arrow', '↓': 'down arrow', because: 'because', nexists: 'there does not exist',
};
const BIG: Record<string, string> = {
  sum: 'the sum', '∑': 'the sum', prod: 'the product', '∏': 'the product', int: 'the integral', '∫': 'the integral',
  iint: 'the double integral', iiint: 'the triple integral', iiiint: 'the quadruple integral', '∬': 'the double integral', '∭': 'the triple integral',
  oint: 'the contour integral', '∮': 'the contour integral', bigcup: 'the union', bigcap: 'the intersection',
  coprod: 'the coproduct', bigsqcup: 'the disjoint union', biguplus: 'the disjoint union', bigoplus: 'the direct sum', bigotimes: 'the tensor product',
  bigvee: 'the disjunction', bigwedge: 'the conjunction',
};
const OPERATORS: Record<string, string> = {
  min: 'the minimum', max: 'the maximum', argmin: 'the arg min', argmax: 'the arg max', sup: 'the supremum',
  inf: 'the infimum', lim: 'the limit', limsup: 'the limit superior', liminf: 'the limit inferior',
};
const FUNCTIONS: Record<string, string> = {
  log: 'log', ln: 'natural log', exp: 'the exponential', sin: 'sine', cos: 'cosine', tan: 'tangent', tanh: 'tanh',
  sinh: 'sinh', cosh: 'cosh', det: 'the determinant', dim: 'the dimension', Pr: 'the probability', deg: 'the degree',
  ker: 'the kernel', gcd: 'the greatest common divisor', arcsin: 'arc sine', arccos: 'arc cosine', arctan: 'arc tangent',
  cot: 'cotangent', csc: 'cosecant', secant: 'secant', coth: 'coth', arg: 'the argument',
  Var: 'the variance', Cov: 'the covariance', mean: 'the mean', std: 'the standard deviation', sign: 'the sign', sgn: 'the sign',
  tr: 'the trace', Tr: 'the trace', rank: 'the rank', softmax: 'softmax',
};
const ACCENTS: Record<string, string> = {
  hat: 'hat', widehat: 'hat', bar: 'bar', overline: 'bar', tilde: 'tilde', widetilde: 'tilde', dot: 'dot',
  ddot: 'double dot', dddot: 'triple dot', mathring: 'ring', overrightarrow: '', underbar: '', vec: '', check: 'check', breve: 'breve', acute: '', grave: '', underline: '',
};
const STYLE_WITH_ARG = new Set([
  'mathbf', 'mathrm', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathscr', 'mathfrak', 'mathbb', 'boldsymbol', 'bm',
  'pmb', 'mathnormal', 'mathds', 'mathbbm', 'operatorname', 'operatorname*', 'mathop', 'mathbin', 'mathrel', 'mathord', 'boxed', 'mbox',
  'smash', 'ensuremath', 'cancel', 'bcancel', 'xcancel', 'mathclap', 'mathstrut',
]);
/** Styles that set several letters as one word, where bold or script letters are usually separate variables. */
const ROMAN = new Set(['mathrm', 'mathsf', 'mathtt', 'mathit', 'mathop', 'operatorname', 'operatorname*']);
const ROMAN_SWITCH = new Set(['\\rm', '\\sf', '\\tt']);
/** Paper macros that TeX itself does not define but that often survive in source. \\mathrm{sec} means seconds, \\sec does not. */
const MACROS: Record<string, string> = { R: 'bbR', E: 'bbE', N: 'bbN', Z: 'bbZ', C: 'bbC', argmax: 'argmax', argmin: 'argmin', softmax: 'softmax', Var: 'Var', Cov: 'Cov', sec: 'secant', lg: 'log' };
const TEXT_CMDS = new Set(['text', 'textrm', 'textbf', 'textit', 'texttt', 'textsc', 'textsf', 'textnormal', 'textup', 'textsl', 'textmd', 'emph', 'mbox', 'hbox']);
const SPACES = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad', 'hspace', 'hspace*', 'vspace', 'vspace*', 'hskip', 'kern', 'thinspace', 'enspace', 'nobreakspace', 'space', 'mskip', 'mkern', 'penalty', 'medspace', 'thickspace', 'negthinspace']);
const IGNORED = new Set([
  'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits', 'nonumber', 'notag', 'big', 'Big',
  'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr', 'bigm', 'Bigm', 'left', 'right',
  'middle', 'bf', 'it', 'cal', 'em', 'normalfont', 'small', 'footnotesize', 'scriptsize', 'tiny', 'normalsize', 'large', 'strut', 'hfill', 'centering', 'bfseries', 'itshape', 'boldmath', 'relax', 'protect', 'hline', 'allowbreak', 'break', 'unboldmath', 'par', 'noindent',
]);

const DIMENSION = '-?[\\d.]+\\s*(?:pt|em|ex|mu|cm|mm|in|sp|bp)';

function tokenize(src: string): string[] {
  const clean = src
    .replace(/(^|[^\\])%[^\n]*\n/g, '$1')
    .replace(new RegExp(`\\\\(?:hskip|kern|mskip|mkern)\\s*${DIMENSION}`, 'g'), ' ')
    .replace(new RegExp(`\\\\\\\\\\s*\\[${DIMENSION}\\]`, 'g'), '\\\\ ')
    .replace(/(\d)\{,\}(\d)/g, '$1,$2')
    .replace(/(?:\\arg|\\(?:mathrm|operatorname|text)\{arg\})(?:\s|\\,|~)*\\(min|max)(?![a-zA-Z])/g, '\\arg$1')
    // "arg" with the variable under it, before "min"
    .replace(/\\arg\s*_\s*(\{[^{}]*\}|\w|\\[a-zA-Z]+)\s*(?:\\,\s*)?\\(min|max)(?![a-zA-Z])/g, '\\arg$2_$1 ')
    // 1e-9 is how code and tables write a power of ten
    .replace(/(^|[^\w.])(\d+(?:\.\d+)?)[eE]([-−]\d+)(?![\w.])/g, '$1$2\\times 10^{$3}')
    .replace(/\\mid\s*\\mid|(?<!\\)\|\s*\|/g, TWO_BARS)
    // TeX draws a long double arrow as two
    .replace(/\\Leftarrow\s*\\Rightarrow(?![a-zA-Z])/g, '\\iff')
    // Integral signs set close together are one multiple integral
    .replace(/\\int(?:(?:\s|\\[!,;: ])*\\int(?![a-zA-Z])){1,3}(?![a-zA-Z])/g, (all) => `\\${'i'.repeat((all.match(/\\int/g) ?? []).length)}nt`);
  const raw = clean.match(/\\(?:operatorname|tag|[hv]space)\*|\\[a-zA-Z]+|\\[^a-zA-Z]|(?<!\d)\.\d+|\d+(?:[.,]\d+)*|:=|=:|\s+|[\s\S]/gu) || [];
  const out: string[] = [];
  let depth = 0;
  for (const tok of raw) {
    if (/^(\(|\[|\\\{|\\lbrace)$/.test(tok)) depth++;
    else if (/^(\)|\]|\\\}|\\rbrace)$/.test(tok)) depth = Math.max(0, depth - 1);
    // "1,024" is one number, "6,3,2,1" and "\{200,400\}" are lists
    if (/^\d.*,/.test(tok) && !(depth === 0 ? /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/ : /^[1-9]\d{0,2}(,\d{3})*,000$/).test(tok)) {
      out.push(...tok.split(/(,)/));
    } else out.push(tok);
  }
  return looseAngles(splitDoubleBars(out));
}

/** `\left\langle … \right|` becomes plain `\langle … |`: a bracket of quantum mechanics ends at whichever bar or angle comes next. */
function looseAngles(toks: string[]): string[] {
  if (!toks.some((t) => ANGLE.test(t))) return toks;
  const nextTo = (i: number) => toks.slice(i + 1, i + 3).find((t) => /\S/.test(t)) ?? '';
  const drop = new Set<number>();
  const open: { at: number; middle: number[] }[] = [];
  toks.forEach((tok, i) => {
    if (tok === '\\left') open.push({ at: i, middle: [] });
    else if (tok === '\\middle') open[open.length - 1]?.middle.push(i);
    else if (tok === '\\right') {
      const pair = open.pop();
      if (pair && (ANGLE.test(nextTo(pair.at)) || ANGLE.test(nextTo(i)))) [pair.at, ...pair.middle, i].forEach((x) => drop.add(x));
    }
  });
  return toks.filter((_t, i) => !drop.has(i));
}

/** Two single bars in a row: a norm, or the end of one absolute value and the start of the next. */
const TWO_BARS = '\uE010';
const ANGLE = /^(?:\\[lr]angle|⟨|⟩)$/;

/** How far to look for a closing bar, so that hostile input cannot make the search quadratic. */
const LOOKAHEAD = 400;

/** `|x||y|` was read as `|x‖y|` above; take the pair apart again when single bars at the same depth surround it. */
function splitDoubleBars(toks: string[]): string[] {
  if (!toks.includes(TWO_BARS)) return toks;
  const out: string[] = [];
  const open = [0];
  toks.forEach((tok, i) => {
    if (/^(\(|\[|\{|\\\{)$/.test(tok)) open.push(0);
    else if (/^(\)|\]|\}|\\\})$/.test(tok) && open.length > 1) open.pop();
    if (tok === '|') open[open.length - 1]++;
    let closesLater = false;
    if (tok === TWO_BARS && open[open.length - 1] % 2 === 1) {
      let depth = 0;
      for (let j = i + 1; j < Math.min(toks.length, i + LOOKAHEAD) && depth >= 0; j++) {
        if (/^(\(|\[|\{|\\\{)$/.test(toks[j])) depth++;
        else if (/^(\)|\]|\}|\\\})$/.test(toks[j])) depth--;
        else if (depth === 0 && toks[j] === '|') closesLater = true;
      }
    }
    if (closesLater) out.push('|', '|');
    else out.push(tok === TWO_BARS ? '\\|' : tok);
  });
  return out;
}

const LETTER = /^[a-zA-Z]$/;
const COMMON_WORDS = new Set(['all', 'arg', 'avg', 'cls', 'end', 'exp', 'inf', 'key', 'lin', 'loss', 'max', 'min', 'new', 'old', 'opt', 'out', 'std', 'sup', 'val', 'step', 'true', 'attn', 'argmax', 'argmin']);

/** Whether a run of single italic letters was typed as a word (pos, lrate) and not as a product (xy, abc). */
function isWord(run: string): boolean {
  const w = run.toLowerCase();
  if (FUNCTIONS[run] && run.length > 2) return true;
  if (!/^[A-Za-z][a-z]{2,}$/.test(run)) return false;
  if (run.length > 12) return true;
  if (COMMON_WORDS.has(w)) return true;
  if ('abcdefghijklmnopqrstuvwxyz'.includes(w)) return false;
  if (w.length === 3) return /^[bcdfghklmnprstvw][aeiou][bcdfgklmnprstvwx]$/.test(w);
  return /[aeiou]/.test(w) && !/[^aeiouy]{4}/.test(w) && (w.match(/[xyz]/g) || []).length < 2;
}

function wordNode(word: string): Node {
  return FUNCTIONS[word] || OPERATORS[word] ? { t: 'cmd', v: word } : { t: 'text', v: word };
}

/** Joins consecutive letters that spell a word. `roman` joins every run, because \\mathrm{ctx} is always one word. */
function joinWords(items: Node[], roman = false): Node[] {
  const out: Node[] = [];
  const isUnderscore = (n: Node | undefined) => n?.t === 'cmd' && n.v === '_';
  const letters = (n: Node | undefined): string => {
    if (!n) return '';
    if (n.t === 'text') return /^\S+$/.test(n.v) ? n.v : '';
    return n.t === 'sym' && LETTER.test(n.v) ? n.v : '';
  };
  for (let i = 0; i < items.length; i++) {
    let j = i;
    let word = '';
    let snake = false;
    let script: Extract<Node, { t: 'script' }> | null = null;
    for (; j < items.length; j++) {
      const n = items[j];
      if (isUnderscore(n) && word && (letters(items[j + 1]) || (items[j + 1]?.t === 'script' && letters((items[j + 1] as { base: Node }).base)))) {
        snake = true;
        word += '_';
        continue;
      }
      if (n.t === 'text' && word && !word.endsWith('_')) break;
      const own = letters(n);
      if (own) {
        word += own;
        if (n.t === 'text' && !isUnderscore(items[j + 1])) {
          j++;
          break;
        }
        continue;
      }
      if (n.t === 'script' && n.base && letters(n.base) && word && (n.base.t !== 'text' || word.endsWith('_'))) {
        script = n;
        word += letters(n.base);
        j++;
      }
      break;
    }
    const count = j - i;
    if (count > 1 && (snake || roman || isWord(word))) {
      const base = snake ? { t: 'text' as const, v: word } : wordNode(word);
      out.push(script ? { ...script, base } : base);
      i = j - 1;
    } else if (count > 1 && script && isWord(word.slice(0, -1))) {
      out.push(wordNode(word.slice(0, -1)), script);
      i = j - 1;
    } else if (count > 1 && !script) {
      out.push(...items.slice(i, j));
      i = j - 1;
    } else out.push(items[i]);
  }
  return out;
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '\\{': '\\}', '\\lbrace': '\\}', '\\langle': '\\rangle', '⟨': '⟩', '\\lfloor': '\\rfloor', '\\lceil': '\\rceil', '⌊': '⌋', '⌈': '⌉', '\\lbrack': ']' };
const CLOSE = new Set([')', ']', '\\}', '\\rbrace', '\\rangle', '⟩', '\\rfloor', '\\rceil', '⌋', '⌉', '\\rbrack']);
const NORM = new Set(['\\|', '\\Vert', '‖', '∥', '\\lVert', '\\rVert', '\\parallel']);
const BAR = new Set(['|', '\\vert', '\\mid', '∣', '\\lvert', '\\rvert']);
const BOLD = new Set(['mathbf', 'boldsymbol', 'bm', 'pmb']);
const isLeftAngle = (tok: string) => tok === '\\langle' || tok === '⟨';
const isRightAngle = (tok: string) => tok === '\\rangle' || tok === '⟩';

class Parser {
  private p = 0;
  private k: string[];
  constructor(tokens: string[]) {
    this.k = tokens;
  }

  private ws() {
    while (this.p < this.k.length && /^\s+$/.test(this.k[this.p])) this.p++;
  }
  private peek() {
    this.ws();
    return this.k[this.p];
  }

  list(stop: (tok: string) => boolean): Node[] {
    return joinWords(this.rawList(stop));
  }

  private rawList(stop: (tok: string) => boolean): Node[] {
    const out: Node[] = [];
    for (;;) {
      const tok = this.peek();
      if (tok === undefined || stop(tok)) break;
      const before = this.p;
      if (ROMAN_SWITCH.has(tok)) {
        this.p++;
        out.push(...joinWords(this.rawList(stop), true));
        break;
      }
      if (tok === '\\choose') {
        this.p++;
        return [{ t: 'frac', a: joinWords(out), b: this.list(stop), binom: true }];
      }
      if (tok === '^' || tok === '_') {
        this.p++;
        const arg = this.arg();
        const last = out[out.length - 1];
        const node: Extract<Node, { t: 'script' }> = last?.t === 'script' && !(tok === '^' ? last.sup : last.sub)
          ? last
          : { t: 'script', base: last && last.t !== 'break' ? (out.pop() as Node) : null };
        if (tok === '^') node.sup = arg;
        else node.sub = arg;
        if (node !== last) out.push(node);
        continue;
      }
      if (tok === "'" || tok === '′') {
        this.p++;
        const last = out.pop() ?? null;
        const prime: Node = { t: 'cmd', v: 'prime' };
        if (last?.t === 'script' && last.sup?.every((x) => val(x) === 'prime')) out.push({ ...last, sup: [...last.sup, prime] });
        else if (last?.t === 'script' && !last.sup) out.push({ ...last, sup: [prime] });
        else out.push({ t: 'script', base: last, sup: [prime] });
        continue;
      }
      const n = this.atom();
      if (n) out.push(...(Array.isArray(n) ? n : [n]));
      if (this.p === before) this.p++;
    }
    return out;
  }

  private arg(): Node[] {
    const tok = this.peek();
    if (tok === undefined) return [];
    if (tok === '{') {
      this.p++;
      const l = this.list((x) => x === '}');
      this.p++;
      return l;
    }
    // A bare number argument is one digit: \frac12, x^10 → x^1 0
    if (/^\d{2,}$/.test(tok)) {
      this.k[this.p] = tok.slice(1);
      return [{ t: 'num', v: tok[0] }];
    }
    const n = this.atom();
    return n ? (Array.isArray(n) ? n : [n]) : [];
  }

  private rawArg(): string {
    this.ws();
    if (this.k[this.p] !== '{') return this.k[this.p++] || '';
    let depth = 0;
    let s = '';
    do {
      const tok = this.k[this.p++];
      if (tok === '{' && depth++ === 0) continue;
      if (tok === '}' && --depth === 0) break;
      s += tok;
    } while (this.p < this.k.length);
    return s;
  }

  private optArg(): Node[] | undefined {
    if (this.peek() !== '[') return undefined;
    this.p++;
    const l = this.list((x) => x === ']');
    this.p++;
    return l;
  }

  private fence(open: string, sized: boolean): Node {
    const isBar = BAR.has(open) || NORM.has(open);
    if (sized) {
      const items = this.list((x) => x === '\\right' || x === '\\end' || x === '}');
      if (this.peek() !== '\\right') return { t: 'fence', open, close: '', items };
      this.p++;
      const c = this.peek();
      this.p++;
      return { t: 'fence', open, close: c ?? '.', items };
    }
    const closes = (x: string) => (BAR.has(open) ? BAR.has(x) : isBar ? NORM.has(x) : CLOSE.has(x));
    const items = this.list((x) => closes(x) || x === '}' || x === '\\right' || x === '&' || x === '\\\\' || x === '\\end');
    const c = this.peek();
    if (c === undefined || !closes(c)) return { t: 'fence', open, close: '', items };
    this.p++;
    return { t: 'fence', open, close: c, items };
  }

  /** `|a|` opens a pair only when a matching bar follows in the same group; `p(y|x)` has none. */
  private barOpens(tok: string): boolean {
    const set = NORM.has(tok) ? NORM : BAR;
    if (tok === '\\mid' || tok === '\\rvert' || tok === '\\rVert') return false;
    // An index at a bar says where a derivative is taken: "f|_{x=0}"
    if (this.k[this.p + 1] === '_') return false;
    let depth = 0;
    for (let i = this.p + 1; i < Math.min(this.k.length, this.p + LOOKAHEAD); i++) {
      const x = this.k[i];
      if (x === '{' || x === '(' || x === '[' || x === '\\{') depth++;
      else if (isRightAngle(x)) continue;
      else if (x === '}' || CLOSE.has(x)) {
        if (--depth < 0) return false;
      } else if (depth === 0 && set.has(x)) return true;
    }
    return false;
  }

  /**
   * The brackets of quantum mechanics, read from the token after `tok`: the state ∣ψ⟩, its
   * partner ⟨ψ∣, the product ⟨φ∣ψ⟩ and the matrix element ⟨φ∣H∣ψ⟩. Null for any other bracket.
   */
  private state(tok: string): Node | null {
    const bars: number[] = [];
    let end = -1;
    let depth = 0;
    for (let i = this.p; i < Math.min(this.k.length, this.p + LOOKAHEAD) && end < 0; i++) {
      const x = this.k[i];
      if (/^(?:\{|\(|\[|\\\{|\\left)$/.test(x)) depth++;
      else if (/^(?:\}|\)|\]|\\\}|\\right)$/.test(x)) {
        if (--depth < 0) break;
      } else if (depth > 0) continue;
      else if (isRightAngle(x)) end = i;
      else if (isLeftAngle(x) || /^(?:&|\\\\|=|\\end)$/.test(x)) break;
      else if (BAR.has(x)) bars.push(i);
    }
    const filled = (from: number, to: number) => {
      const inside = this.k.slice(from, to).filter((x) => /\S/.test(x));
      const sign = /^(?:[+\-−,⊗]|\\otimes)$/;
      return inside.length > 0 && !/^[\^_]$/.test(inside[0]) && !sign.test(inside[0]) && !sign.test(inside[inside.length - 1]);
    };
    const part = (to: number) => {
      const items = this.list(() => this.p >= to);
      this.p = to + 1;
      return items;
    };
    if (!isLeftAngle(tok)) return end > 0 && bars.length === 0 && filled(this.p, end) ? { t: 'fence', open: 'ket', close: '⟩', items: part(end) } : null;
    if (bars.length === 0 || bars.length > 2 && end > 0) return null;
    const cuts = end > 0 ? [...bars, end] : [];
    if (cuts.length > 0 && cuts.every((to, i) => filled(i === 0 ? this.p : cuts[i - 1] + 1, to))) {
      const items = cuts.flatMap((to, i): Node[] => (i === 0 ? part(to) : [{ t: 'sym', v: '|' }, ...part(to)]));
      return { t: 'fence', open: '⟨', close: '⟩', items };
    }
    return filled(this.p, bars[0]) ? { t: 'fence', open: 'bra', close: '|', items: part(bars[0]) } : null;
  }

  private environment(env: string): Node {
    if (/^(array|tabular|subarray|align(ed)?at)/.test(env)) {
      if (this.peek() === '[') this.optArg();
      this.rawArg();
    }
    const rows: Node[][][] = [[]];
    for (;;) {
      const cell = this.list((x) => x === '&' || x === '\\\\' || x === '\\end' || x === '\\cr');
      rows[rows.length - 1].push(cell);
      const tok = this.peek();
      this.p++;
      if (tok === '\\\\' || tok === '\\cr') {
        if (this.peek() === '[') this.optArg();
        rows.push([]);
      } else if (tok !== '&') {
        if (tok === '\\end') this.rawArg();
        break;
      }
    }
    return { t: 'rows', env, rows: rows.filter((r) => r.some((c) => c.length > 0)) };
  }

  private atom(): Node | Node[] | null {
    const tok = this.peek();
    if (tok === undefined) return null;
    this.p++;
    if (tok === '{') {
      const items = this.list((x) => x === '}');
      this.p++;
      return items.length === 1 ? items[0] : { t: 'group', items };
    }
    if (/^\.?\d/.test(tok)) return { t: 'num', v: tok };
    if (BAR.has(tok) || isLeftAngle(tok)) {
      const state = this.state(tok);
      if (state) return state;
    }
    if (NORM.has(tok) || BAR.has(tok)) {
      this.p--;
      const opens = this.barOpens(tok);
      this.p++;
      return opens ? this.fence(tok, false) : { t: 'sym', v: NORM.has(tok) ? '‖' : '|' };
    }
    if (OPEN[tok]) return this.fence(tok, false);
    if (tok[0] !== '\\') return tok === '~' || tok === '&' ? null : { t: 'sym', v: tok };
    const name = tok.slice(1);
    if (name === '\\' || name === 'newline') return { t: 'break' };
    if (SPACES.has(name)) {
      if (/^(h|v)space\*?$/.test(name)) this.rawArg();
      return /quad/.test(name) ? { t: 'break' } : null;
    }
    if (name === 'left') {
      const open = this.peek();
      this.p++;
      return this.fence(open ?? '', true);
    }
    if (IGNORED.has(name)) return null;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac' || name === 'nicefrac' || name === 'sfrac')
      return { t: 'frac', a: this.arg(), b: this.arg() };
    if (/^[dt]?binom$/.test(name)) return { t: 'frac', a: this.arg(), b: this.arg(), binom: true };
    if (name === 'sqrt') {
      const n = this.optArg();
      return { t: 'sqrt', a: this.arg(), n };
    }
    if (name in ACCENTS) return { t: 'accent', v: name, a: this.arg() };
    if (name === 'not') {
      const n = this.arg()[0];
      return { t: 'cmd', v: `not ${val(n)}` };
    }
    if (TEXT_CMDS.has(name)) return this.text(this.rawArg());
    if (name === 'begin') return this.environment(this.rawArg());
    if (name === 'stackrel' || name === 'overset' || name === 'underset') {
      const over = this.arg();
      const base = this.arg();
      const defines = val(base[0]) === '=' && name !== 'underset' && /^(def|Delta|triangle|△|)$/.test(plain(over));
      if (defines) return { t: 'cmd', v: 'coloneqq' };
      return name === 'underset' ? { t: 'script', base: group(base), sub: over } : base;
    }
    if (name === 'substack') return this.arg();
    if (name === 'underbrace' || name === 'overbrace') {
      const body = this.arg();
      const mark = this.peek();
      if (mark !== '_' && mark !== '^') return group(body);
      this.p++;
      return [group(body), { t: 'label', a: this.arg() }];
    }
    if (name === 'label' || name === 'tag' || name === 'tag*' || name === 'ref' || name === 'eqref' || name === 'cite' || name === 'color' || name === 'phantom' || name === 'hphantom' || name === 'vphantom') {
      if (name === 'color') this.optArg();
      this.rawArg();
      return null;
    }
    if (name === 'textcolor') {
      this.optArg();
      this.rawArg();
      return this.arg();
    }
    if (STYLE_WITH_ARG.has(name)) {
      let a = this.arg();
      if (ROMAN.has(name)) a = joinWords(a, true);
      // conv1d, 1SS: digits belong to the name
      const isName = a.length > 1 && a.some((n) => n.t === 'text') && a.every((n) => n.t === 'text' || n.t === 'num' || (n.t === 'sym' && LETTER.test(n.v)));
      if (ROMAN.has(name) && isName) a = [{ t: 'text', v: plain(a) }];
      if (a.length === 1 && a[0].t === 'text' && (FUNCTIONS[a[0].v] || OPERATORS[a[0].v])) a = [wordNode(a[0].v)];
      if (/^operatorname|^mathop$/.test(name) && a.length > 1 && a.every((n) => n.t === 'text' || n.t === 'sym' || (n.t === 'cmd' && !!OPERATORS[n.v]))) {
        a = [wordNode(a.map((n) => ('v' in n ? n.v : '')).join(''))];
      }
      const only = a.length === 1 && (a[0].t === 'sym' || a[0].t === 'num') ? a[0].v : '';
      if (only && /^math(bb|ds|bbm)$/.test(name)) return { t: 'cmd', v: `bb${only}` };
      if (/^[NU]$/.test(only) && /^math(cal|scr)$/.test(name)) return { t: 'cmd', v: `cal${only}` };
      if (BOLD.has(name) && a.length === 1 && (a[0].t === 'sym' || a[0].t === 'cmd')) return { ...a[0], bold: true };
      return group(a);
    }
    if (name === '{' || name === '}') return { t: 'sym', v: name };
    return { t: 'cmd', v: MACROS[name] ?? name };
  }

  /** \\text{…} may switch back to maths with $…$. */
  private text(raw: string): Node {
    const parts = raw.replace(/(\d)\s*\$\s*\\times\s*\$\s*(?=\d)/g, '$1×').replace(/\\(ref|eqref|cite|label)\s*\{[^}]*\}/g, '').split('$');
    const items = parts.map((part, i): Node =>
      i % 2 === 1 && parts.length > 2
        ? group(new Parser(tokenize(part)).list(() => false))
        : { t: 'text', v: part.replace(/\\_/g, '_').replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}~\\]/g, ' ') });
    return group(items.filter((n) => n.t !== 'text' || n.v !== ''));
  }
}

function group(items: Node[]): Node {
  return items.length === 1 ? items[0] : { t: 'group', items };
}

const BB: Record<string, string> = {
  bbR: 'the reals', bbN: 'the natural numbers', bbZ: 'the integers', bbC: 'the complex numbers', bbQ: 'the rationals',
  bbE: 'the expected value', bbP: 'the probability', bb1: 'the indicator', bbI: 'the indicator', bbV: 'the variance',
};

function val(n: Node | undefined): string {
  return n && (n.t === 'sym' || n.t === 'cmd') ? n.v : '';
}

/** The letters of a label such as KL, whichever way it was typeset. */
function plain(items: Node[] | undefined): string {
  return (items ?? []).map((n) => ('v' in n ? n.v.trim() : n.t === 'group' ? plain(n.items) : '?')).join('');
}

const ABBREVIATIONS: Record<string, string> = { ctx: 'context', attn: 'attention', embd: 'embedding' };
const UNITS = /\/(?=(tokens?|s|sec|seconds?|steps?|days?|hours?|layers?|samples?|examples?|params?|parameters?)\b)/g;

/** Splits a camel-case, hyphenated or snake-case name so a voice reads it as words. */
export function speakWord(word: string): string {
  const said = word
    .replace(/\bs\.\s?t\.(?=\s|$)/g, 'such that')
    .replace(/^\s*-/, '')
    .replace(UNITS, ' per ')
    .replace(/[_/]/g, ' ')
    .replace(/([a-z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Z]{2,})([A-Z][a-z]{2,})/g, '$1 $2')
    .replace(/[()[\]:]/g, ',')
    .replace(/%/g, ' percent ')
    .replace(/=/g, ' equals ')
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .replace(/×/g, ' by ')
    .replace(/’/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[^\x00-\x7f]/gu, (c) => (GREEK[c] ? ` ${GREEK[c]} ` : /[\p{Lu}\p{Ll}\p{Lo}\p{N}]/u.test(c) ? c : ' '))
    .replace(/[^\p{L}\p{N}\s,.;'?-]/gu, ' ')
    .replace(/(^|\s)-+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (ABBREVIATIONS[said]) return ABBREVIATIONS[said];
  return /^[^aeiouy\s\d.,A-Z]{2,3}$/.test(said) ? said.split('').join(' ') : said;
}

function wordCount(s: string): number {
  return s ? s.split(' ').length : 0;
}

const isDots = (n: Node | undefined) => /^(ldots|cdots|dots|dotsc|dotsb|dotsm|dotsi|dotso|vdots|ddots|…|⋯)$/.test(val(n));
const isSign = (n: Node | undefined) => /^([+\-−±]|pm|mp)$/.test(val(n));
const isTimes = (n: Node | undefined) => /^(×|times)$/.test(val(n));
const isTilde = (n: Node | undefined) => /^(sim|∼)$/.test(val(n));
const isDot = (n: Node | undefined) => /^(cdot|·|⋅)$/.test(val(n));
const isNabla = (n: Node | undefined) => /^(nabla|∇)$/.test(val(n));
const isLetter = (n: Node | undefined) => (n?.t === 'sym' && /^\p{L}$/u.test(n.v)) || (n?.t === 'cmd' && GREEK_CMDS.has(n.v));
const isInteger = (n: Node | undefined) => n?.t === 'num' && /^\d+$/.test(n.v);
const hasRelation = (items: Node[]) => items.some((n) => !!RELATIONS[val(n)] && !/^(in|∈)$/.test(val(n)));

/** A sum or difference at the top level, which needs "the quantity" when something acts on all of it. */
function isAdditive(items: Node[]): boolean {
  if (items.length === 1 && items[0].t === 'group') return isAdditive(items[0].items);
  return items.some((n, i) => i > 0 && isSign(n));
}

function splitAt(items: Node[], separators: string[]): Node[][] {
  const parts: Node[][] = [[]];
  for (const n of items) {
    if (separators.includes(val(n))) parts.push([]);
    else parts[parts.length - 1].push(n);
  }
  return parts;
}

/** Joins "a" and "b" as "a and b", with a comma when the first part is long enough to need one. */
function joinAnd(a: string, b: string): string {
  return `${a}${/,| (plus|minus|over) /.test(a) || wordCount(a) > 6 ? ',' : ''} and ${b}`;
}

const NAMED_FRACTIONS: Record<string, string> = { '1/2': 'one half', '1/3': 'one third', '2/3': 'two thirds', '1/4': 'one quarter', '3/4': 'three quarters' };

function speakSub(items: Node[], base: string): string {
  if (/^(log)$/.test(base)) return `base ${speakList(items)}`;
  if (items.length === 1 && items[0].t === 'group') return speakSub(items[0].items, base);
  const only = items.length === 1 ? items[0] : undefined;
  if (/^(\*|∗|ast|star|⋆)$/.test(val(only))) return 'star';
  if (only?.t === 'text' && only.v.trim().length > 1) return speakWord(only.v);
  if (only?.t === 'cmd' && (OPERATORS[only.v] || FUNCTIONS[only.v])) return only.v;
  // Labels such as D_{KL}, but not index pairs such as M_{ij}
  if (items.length > 1 && items.every((n) => n.t === 'sym' && /^[A-Z]$/.test(n.v))) return `sub ${plain(items).split('').join(' ')}`;
  const list = only?.t === 'fence' && only.open === '(' ? only.items : items;
  const parts = splitAt(list, [',']).filter((p) => p.length > 0);
  if (parts.length > 1 && !list.some(isDots)) {
    const indices = parts.every((p) => p.length === 1 && (isLetter(p[0]) || p[0].t === 'num')) && !parts.every((p) => p[0].t === 'num');
    // "sub i j", "sub t comma n sub h"; from three entries on, plain commas are easier to follow
    if (parts.length === 2 || indices) return `sub ${parts.map((p) => speakList(p, true)).join(indices && parts.length < 4 ? ' ' : parts.length === 2 ? ' comma ' : ', ')}`;
  }
  return `sub ${speakList(list, true)}`;
}

function rootLetter(n: Node | null | undefined): Node | undefined {
  if (!n) return undefined;
  if (n.t === 'script') return rootLetter(n.base);
  if (n.t === 'accent') return rootLetter(n.a[0]);
  return n;
}

/** Where T also marks a subscript, as in u_i^T = R_T^{-1} R_S u_i, it names a frame and does not transpose. */
const SUB_T = /_(?:T|\{T\})/;
const TRANSPOSED = /_(?:T|\{T\})\s*\^\s*(?:T|\{T\})|\\top\b/;
let labelT = false;

const TENSOR_INDEX = /^(?:mu|nu|rho|sigma|alpha|beta|gamma|delta|kappa|lambda|[μνρσαβγδκλ])$/;

function speakSup(items: Node[], base: Node | null, hasSub = false): string {
  if (items.length === 1 && items[0].t === 'group') return speakSup(items[0].items, base, hasSub);
  const one = items.length === 1 ? items[0] : undefined;
  const v = one && 'v' in one ? one.v.trim() : '';
  const primes = items.findIndex((n) => !/^(prime|′)$/.test(val(n)));
  if (primes !== 0) {
    const said = ['prime', 'double prime', 'triple prime'][(primes === -1 ? items.length : primes) - 1] ?? 'prime';
    return primes === -1 ? said : `${said} ${speakSup(items.slice(primes), base, hasSub)}`;
  }
  const root = rootLetter(base);
  const powerOfTen = root?.t === 'num' && root.v === '10';
  if (v === '2' && !powerOfTen) return 'squared';
  if (v === '3' && !powerOfTen) return 'cubed';
  if (/^(top|⊤|intercal|⊺)$/.test(v)) return 'transpose';
  // Capitals and matrices are transposed; numbers, Greek scalars and roots are raised to a power
  const isPower = root?.t === 'num' || root?.t === 'sqrt' || root?.t === 'frac' || (root?.t === 'cmd' && /^(bbR|[a-z]+)$/.test(root.v) && !FUNCTIONS[root.v]);
  if (v === 'T' && !isPower) return hasSub && labelT ? 'superscript T' : 'transpose';
  if (/^(∗|\*|ast|star|⋆)$/.test(v)) return 'star';
  if (/^(dagger|†)$/.test(v)) return 'dagger';
  if (/^(ddagger|‡)$/.test(v)) return 'double dagger';
  if (/^(perp|⊥)$/.test(v)) return 'perp';
  // An unpaired electron: HO₂•, and BP•− with a charge
  const [dot, charge] = items.map(val);
  if (/^(bullet|•)$/.test(dot) && items.length < 3) return charge ? (/^\+$/.test(charge) ? 'radical cation' : 'radical anion') : 'radical';
  // ΔG° and E° are standard values; 90° is an angle
  if (/^(circ|∘|°)$/.test(v)) return root?.t === 'num' || !root ? 'degrees' : /^[EGHS]$/.test(val(root)) ? 'naught' : 'circle';
  // The charge of an ion: Ca^{2+}
  if (items.length === 2 && items[0].t === 'num' && /^[+\-−]$/.test(val(items[1]))) return `${items[0].v} ${val(items[1]) === '+' ? 'plus' : 'minus'}`;
  // The indices of a tensor are no powers: σ^{μν}, F^{ij}
  const indices = items.map(val);
  if (items.length > 1 && indices.every((x) => TENSOR_INDEX.test(x))) return speakList(items);
  if (items.length > 1 && items.length < 5 && root?.t === 'sym' && indices.every((x) => /^[i-n]$/.test(x))) return `superscript ${speakList(items)}`;
  if (/^[+]$/.test(v)) return 'plus';
  if (/^[-−]$/.test(v)) return 'minus';
  if (/^(times|×)$/.test(v)) return 'superscript times';
  if (RELATIONS[v]?.startsWith('is ')) return `superscript ${RELATIONS[v].slice(3)}`;
  if (one?.t === 'cmd' && (OPERATORS[v] || FUNCTIONS[v])) return `superscript ${v}`;
  const inverse = items.length === 2 && /^[-−]$/.test(val(items[0])) && items[1].t === 'num' && items[1].v === '1';
  if (inverse && root?.t !== 'num') return 'inverse';
  if (one?.t === 'fence') return `superscript ${speakList(one.items)}`;
  if (one?.t === 'text' && (v.length > 1 || (hasSub && /^[a-z]$/.test(v)))) return `superscript ${speakWord(v)}`;
  // Labels such as "aq, sat" or "aq → b" name a state, they are not powers
  if (items.some((n) => (n.t === 'text' && n.v.trim().length > 1) || /^(?:to|→|rightarrow|longrightarrow)$/.test(val(n)))) {
    return `superscript ${splitAt(items, ['to', '→', 'rightarrow', 'longrightarrow']).map((part) => speakList(part).replace(/,/g, '')).join(' to ')}`;
  }
  const capitals = items.every((n) => (n.t === 'sym' && /^[A-Z]$/.test(n.v)) || (n.t === 'text' && /^[A-Z]$/.test(n.v)));
  // x^N is a power, but in q_t^C the capital is a label
  if (capitals && !hasSub && items.length === 1 && (base?.t === 'fence' || (base?.t === 'sym' && /^[a-z]$/.test(base.v)))) return `to the ${v}`;
  if (capitals && !isPower) return `superscript ${plain(items).split('').join(' ')}`;
  return `to the ${speakList(items)}`;
}

/** "1 ≤ i ≤ n" is said "i from 1 to n". */
function speakRange(items: Node[]): string {
  const parts = splitAt(items, ['leq', 'le', '≤', 'leqslant']);
  return parts.length === 3 && !hasRelation(parts.flat()) && !items.some((n) => val(n) === ',')
    ? `${speakList(parts[1])} from ${speakList(parts[0])} to ${speakList(parts[2])}`
    : '';
}

/** Whether the minus sign at a place means "to": "\\lambda\\approx 0.3-0.6" and "(170-180^{\\circ}C)", but not "4-2\\epsilon" */
function isRange(items: Node[], at: number): boolean {
  const [low, high, before, after] = [items[at - 1], items[at + 1], items[at - 2], items[at + 2]];
  const isDegrees = high?.t === 'script' && high.base?.t === 'num' && /^(circ|∘|°)$/.test(plain(high.sup));
  const top = isDegrees ? high.base : high;
  if (low?.t !== 'num' || top?.t !== 'num' || !isRising(low.v, (top as { v: string }).v)) return false;
  const starts = !before || before.t === 'break' || before.t === 'text' || (!!RELATIONS[val(before)] && !hasRelation(items.slice(at + 2))) || /^[,;]$/.test(val(before));
  const ends = !after || after.t === 'break' || after.t === 'text' || isTimes(after) || !!RELATIONS[val(after)] || /^(?:[,;.]|%)$/.test(val(after));
  return starts && ends;
}

/** "from i equals 1 to n", "over x in S" */
function speakLimits(sub: Node[] | undefined, sup: Node[] | undefined, isIntegral: boolean): string {
  const low = sub ? speakList(sub, true) : '';
  const high = sup ? speakList(sup) : '';
  if (low && high) return ` ${isIntegral || hasRelation(sub ?? []) ? `from ${low} to` : `over ${low} up to`} ${high}`;
  if (low) return / equals [^,]+$/.test(low) && !low.includes(',') && !isIntegral ? ` from ${low}` : ` over ${low}`;
  return high ? ` up to ${high}` : '';
}

function speakNorm(n: Extract<Node, { t: 'fence' }>, sub?: Node[], sup?: Node[]): string {
  const p = sub ? speakList(sub) : '';
  const kind = !p ? 'norm' : /^\d+$/.test(p) ? `L${p} norm` : p === 'F' ? 'Frobenius norm' : `${p} norm`;
  const power = sup ? speakSup(sup, null) : '';
  const inner = n.items.length === 1 && isDot(n.items[0]) ? '' : ` of ${speakList(n.items)}`;
  if (power === 'squared') return `the squared ${kind}${inner}`;
  return `the ${kind}${inner}${power ? `, ${power}` : ''}`;
}

/** `D_{KL}`, `\mathbb{D}_{\text{KL}}` or a plain `KL`: which divergence it is, if any. */
function divergenceName(n: Node | undefined): string {
  if (n?.t === 'text' && /^(KL|JS)$/.test(n.v)) return n.v;
  if (n?.t !== 'script' || n.sup || !/^(D|bbD)$/.test(plain(n.base ? [n.base] : []))) return '';
  const name = plain(n.sub);
  return /^(KL|JS)$/i.test(name) ? name.toUpperCase() : '';
}

const PROSE = /(^|\s)(if|for|where|and|or|with|when|otherwise|to|from|at|in|is|as|by|on|of|the|per|that|all)(\s|$)/i;
const WITH_ARGUMENTS = /^bb[EPVI1D]$/;

const isPlainLetterV = (v: string, fence: Extract<Node, { t: 'fence' }>) => v === 'bbV' && fence.open === '(' && fence.items.length === 1 && isLetter(fence.items[0]) && !/^[A-Z]$/.test(val(fence.items[0]));

/** "(1 ≤ j ≤ r)" after a formula says for which j it holds; P(1 ≤ X ≤ r) does not. */
function isCondition(callee: string, items: Node[]): boolean {
  if (/^(?:[pqfgFPQEI]|pi|π|Pr|bb.|cal.)$/.test(callee) || FUNCTIONS[callee] || OPERATORS[callee]) return false;
  return isLetter(items[0]) || items[0]?.t === 'num' || items[0]?.t === 'script' ? items.some((n) => /^(?:leq?|geq?|leqslant|geqslant|in|[≤≥∈])$/.test(val(n))) && !items.some((n) => /^(?:\||mid|[;:])$/.test(val(n))) : false;
}

/** Whether `base ( … )` is a function call and not a product. */
function looksLikeCall(base: Node | undefined, fence: Extract<Node, { t: 'fence' }>): boolean {
  if (!base || !['(', '[', '\\{', '\\lbrace', '\\lbrack'].includes(fence.open)) return false;
  const b = rootLetter(base) as Node;
  if (!b || b.t === 'group' || b.t === 'fence') return false;
  if (b.t === 'text') return !PROSE.test(b.v) && (!/\s/.test(b.v.trim()) || b.v === b.v.trim());
  const v = val(b);
  // ℂ(y) is a tensor or a function; the complex numbers take no arguments. 𝕍(y) as well, where 𝕍[x] is a variance
  if (/^bb[RNZCQ]$/.test(v) || isPlainLetterV(v, fence)) return true;
  if (isCondition(v, fence.items)) return false;
  if (WITH_ARGUMENTS.test(v) || FUNCTIONS[v] || OPERATORS[v]) return true;
  if (v === 'E' && fence.open === '[') return true;
  if (!isLetter(b) || fence.open !== '(') return false;
  // Q(K^T V) is a product of matrices, H(X) is a function of X
  if (/^[A-Z]$/.test(v) && !/^[EFGHLOPV]$/.test(v) && fence.items.length > 1 && fence.items.every(isOperand)) return false;
  if (fence.items.some((n) => /^([,|;‖:]|mid)$/.test(val(n)))) return true;
  return !isAdditive(fence.items) || /^[fghpqFGLHOPVσϕφπ]$/.test(v) || /^(sigma|phi|varphi|pi|psi)$/.test(v);
}

function speakArguments(callee: string, items: Node[]): string {
  if (/^(max|min|Cov)$/.test(callee)) {
    const args = splitAt(items, [',']);
    if (args.length === 2 && args.every((a) => a.length > 0)) return joinAnd(speakList(args[0]), speakList(args[1]));
  }
  return speakList(items, /^[pPq]$/.test(callee));
}

/** Bayesian and statistics notation: "a normal distribution over x with mean m and variance v". */
function speakDistribution(kind: string, items: Node[]): string {
  const [head, tail] = splitAt(items, [';', '|', 'mid']);
  let args = splitAt(tail ?? head, [',']);
  let over = tail ? head : null;
  if (!tail && args.length === 3) {
    over = args[0];
    args = args.slice(1);
  }
  if (args.length !== 2 || args.some((a) => a.length === 0)) return '';
  const of = over ? ` over ${speakList(over)}` : '';
  if (kind === 'U') return `a uniform distribution${of} from ${speakList(args[0])} to ${speakList(args[1])}`;
  const spread = speakList(args[1]);
  const name = /\b(?!L\d)([A-Z]|Sigma|Lambda)\b/.test(spread) ? 'covariance' : 'variance';
  return `a normal distribution${of} with mean ${joinAnd(speakList(args[0]), `${name} ${spread}`)}`;
}

const DERIVATIVE_ORDER: Record<string, string> = { '2': 'second ', '3': 'third ' };

/** Reads ∂f/∂x and df/dx as derivatives; null when the fraction is not one. */
function speakDerivative(a: Node[], b: Node[]): string | null {
  const head = (n: Node | undefined) => (n?.t === 'script' && !n.sub ? n.base ?? undefined : n);
  const mark = (n: Node | undefined) => {
    const h = head(n);
    return /^(partial|∂)$/.test(val(h)) ? 'partial ' : plain(h ? [h] : []) === 'd' ? 'd' : '';
  };
  const kind = mark(a[0]);
  if (!kind || mark(b[0]) !== kind || b.length < 2 || b[0].t === 'script') return null;
  if (kind === 'd' && b.length !== 2) return null;
  const variables: string[] = [];
  let current: Node[] = [];
  for (const n of [...b.slice(1), b[0]]) {
    if (mark(n) !== kind) {
      current.push(n);
      continue;
    }
    // ∂x² names the variable x; the order is already in the numerator
    const last = current[current.length - 1];
    if (a[0].t === 'script' && last?.t === 'script' && last.base) current[current.length - 1] = last.sub ? { ...last, sup: undefined } : last.base;
    variables.push(speakList(current));
    current = [];
  }
  const order = a[0].t === 'script' && a[0].sup ? DERIVATIVE_ORDER[plain(a[0].sup)] ?? '' : '';
  const of = a.length > 1 ? ` of ${speakList(a.slice(1))}` : '';
  return `the ${order}${kind === 'd' ? '' : kind}derivative${of} with respect to ${variables.join(' and ')}${of ? '' : ' of'}`;
}

/** "over delta X, all squared" would square the fraction */
const asDivisor = (said: string) => said.replace(/^(?!the quantity )(.*), all (squared|cubed|to the .*)$/, 'the quantity $1, $2');

/** `afterSign`: in "x − (1−a)/b" the numerator has to be marked off from the x before it. */
function speakFraction(a: Node[], b: Node[], afterSign: boolean): string {
  const top = speakList(a);
  const bottom = b.length === 1 && b[0].t === 'script' ? asDivisor(speakList(b)) : speakList(b);
  const named = NAMED_FRACTIONS[`${top}/${bottom}`];
  if (named) return named;
  let link = ' over';
  if (isAdditive(a) && afterSign) return `the quantity ${top}, over ${isAdditive(b) ? 'the quantity ' : ''}${bottom}`;
  if (isAdditive(a)) link = wordCount(top) > 8 ? ', all divided by' : ', all over';
  else if (/,| (over|given) /.test(top) || wordCount(top) > 8) link = ', divided by';
  else if (wordCount(top) > 6) link = ', over';
  return `${top}${link} ${isAdditive(b) ? 'the quantity ' : ''}${bottom}`;
}

function speakSet(items: Node[]): string {
  const bar = items.findIndex((n) => /^(\||mid|:)$/.test(val(n)));
  if (bar > 0) return `the set of ${speakList(items.slice(0, bar))} such that ${speakList(items.slice(bar + 1))}`;
  return `the set ${items.some((n) => val(n) === ',') ? '' : 'of '}${speakList(items)}`;
}

function isSignedNumber(items: Node[]): boolean {
  const rest = items.length === 2 && isSign(items[0]) ? items.slice(1) : items;
  return rest.length === 1 && (rest[0].t === 'num' || /^(infty|∞)$/.test(val(rest[0])));
}

/** `grouped` is set when a neighbour acts on the whole bracket, as in 2(a+b) or (a+b)^2. */
function speakFence(n: Extract<Node, { t: 'fence' }>, grouped: boolean): string {
  const inner = speakList(n.items);
  if (!inner) return '';
  if (n.open === 'ket' || n.open === 'bra') return `${n.open} ${inner}`;
  if (NORM.has(n.open)) return speakNorm(n);
  if (BAR.has(n.open)) return `the ${/^(\\{|\\lbrace)$/.test(n.items[0]?.t === 'fence' ? n.items[0].open : '') ? 'size' : 'absolute value'} of ${inner}`;
  if (/floor|⌊/.test(n.open)) return `the floor of ${inner}`;
  if (/ceil|⌈/.test(n.open)) return `the ceiling of ${inner}`;
  const choose = n.items.length === 1 ? n.items[0] : undefined;
  if (choose?.t === 'script' && !choose.base && choose.sub && choose.sup) return `${speakList(choose.sup)} choose ${speakList(choose.sub)}`;
  if (choose?.t === 'rows' && n.close === '.') return speakRows({ ...choose, env: 'cases' });
  if (choose?.t === 'rows') return choose.env === 'array' ? speakRows({ ...choose, env: 'matrix' }) : inner;
  if (n.close && /\{|lbrace/.test(n.open)) return speakSet(n.items);
  if (n.close && n.open === '[') {
    const range = splitAt(n.items, [',']);
    if (range.length === 2 && range.every(isSignedNumber)) return `the interval from ${speakList(range[0])} to ${speakList(range[1])}`;
    const joined = splitAt(n.items, [';']);
    if (joined.length > 1 && joined.every((p) => p.length > 0)) return joined.length === 2 ? `the concatenation of ${joinAnd(speakList(joined[0]), speakList(joined[1]))}` : `the concatenation of ${inner}`;
  }
  const isList = n.items.some((x) => val(x) === ',');
  const states = n.open === '⟨' ? splitAt(n.items, ['|']) : [];
  if (states.length === 2) return `the inner product of ${joinAnd(speakList(states[0]), speakList(states[1]))}`;
  if (states.length === 3) return states.map((part) => speakList(part)).join(', ');
  // ⟨S⟩ is a mean; with a comma or a bar inside it is a product of two things
  if (/langle|⟨/.test(n.open) && n.close && !isList && !n.items.some((x) => /^(?:\||mid|vert)$/.test(val(x)))) return `the average ${inner.startsWith('the ') ? 'of ' : ''}${inner}`;
  return grouped && !isList && (isAdditive(n.items) || (wordCount(inner) > 3 && !inner.startsWith('the ') && / (over|times) /.test(inner))) ? `the quantity ${inner}` : inner;
}

function speakRows(n: Extract<Node, { t: 'rows' }>, terse = false): string {
  if (/^[dr]?cases/.test(n.env)) {
    return n.rows
      .map((r, i) => {
        const cond = r.slice(1).map((c) => speakList(c)).join(' ').trim();
        const joined = cond ? (/^(if|when|for|otherwise|where|else)\b/.test(cond) ? `, ${cond}` : `, when ${cond}`) : '';
        return `${i === 0 ? 'either ' : 'or '}${speakList(r[0] ?? [])}${joined}`;
      })
      .join('; ');
  }
  if (/matrix/.test(n.env)) {
    // A row of only ⋮ and ⋱ stands for the rows left out
    const rows = n.rows.map((r) => (r.every((c) => c.length === 0 || c.every(isDots)) ? 'and so on' : r.map((c) => speakList(c)).filter(Boolean).join(', ')));
    const columns = Math.max(0, ...n.rows.map((r) => r.length));
    if (columns < 2) return n.rows.every((r) => r[0]?.[0]?.t === 'text' || r[0]?.[0]?.t === 'group') ? rows.join('; ') : `the column vector ${rows.join('; ')}`;
    if (n.rows.length === 1) return `the row vector ${rows[0]}`;
    const size = rows.includes('and so on') ? 'a matrix' : `a ${n.rows.length} by ${columns} matrix`;
    return `${size} with rows ${rows.join('; ')}`;
  }
  // Conditions set below each other under a sum
  if (terse) return n.rows.map((r) => speakList(r.flat(), true)).filter(Boolean).join(' and ');
  return n.rows
    .map((r) => speakList(r.flat()))
    .filter(Boolean)
    .reduce((text, row) => {
      if (!text) return row;
      if (/ (plus|minus|times|equals|of)$/.test(text) || /^(plus|minus|times) /.test(row)) return `${text}, ${row}`;
      return `${text}; ${/^(equals|is )/.test(row) ? `which ${row}` : row}`;
    }, '');
}

/**
 * How a spoken piece connects to the next one.
 * `group`: its end is unclear by ear, so a pause (and "times" before a factor) must follow.
 * `loose`: a pause is enough, as after "h sub t minus 1".
 */
type Tail = '' | 'group' | 'loose';
type Kind = 'rel' | 'bin' | 'op' | 'atom' | 'prose' | 'punct' | 'start';

/** Script nodes that read as an operator applied to what follows: sums, maxima, gradients, expectations. */
function speakOperator(n: Extract<Node, { t: 'script' }>): string {
  const v = val(n.base ?? undefined);
  if (BIG[v]) return `${BIG[v]}${speakLimits(n.sub, n.sup, /int/.test(v) || v === '∫')} of`;
  if (/^lim/.test(v) && n.sub) return `${OPERATORS[v]} as ${speakList(n.sub, true)} of`;
  if (/^(partial|∂)$/.test(v) && n.sub && !n.sup) return `the partial derivative with respect to ${speakList(n.sub)} of`;
  if (OPERATORS[v] && !n.sup) return `${OPERATORS[v]}${n.sub ? ` over ${speakList(n.sub, true)}` : ''} of`;
  if (isNabla(n.base ?? undefined)) {
    if (!n.sup) return `the gradient with respect to ${speakList(n.sub ?? [])} of`;
    const by = n.sub ? ` with respect to ${speakList(n.sub)}` : '';
    if (plain(n.sup) === '2') return `the Laplacian${by} of`;
    const power = speakSup(n.sup, null);
    return `grad ${/^to the \D/.test(power) ? power.slice(7) : power}${by} of`;
  }
  const expectation = v === 'bbE' || (v === 'E' && !!n.sub?.some((x) => isTilde(x)));
  if (expectation && n.sub && !n.sup) return `the expected value over ${speakList(n.sub, true)} of`;
  if (/^bb[PV]$/.test(v) && n.sub && !n.sup) return `${BB[v]} under ${speakList(n.sub, true)} of`;
  return '';
}

/** `inUnits`: a number comes before, as in 10^{12} M_⊙. */
function speakScript(n: Extract<Node, { t: 'script' }>, inUnits = false): { text: string; tail: Tail } {
  const v = val(n.base ?? undefined);
  const { base } = n;
  if (n.sub && !n.sup && base?.t === 'sym') {
    const body = /^(?:odot|⊙|☉)$/.test(plain(n.sub)) ? 'solar' : /^(?:oplus|⊕)$/.test(plain(n.sub)) ? 'earth' : '';
    const unit = body && ({ M: ['mass', 'masses'], R: ['radius', 'radii'], L: ['luminosity', 'luminosities'] } as Record<string, string[]>)[v];
    if (unit) return { text: inUnits ? `${body} ${unit[1]}` : `the ${body} ${unit[0]}`, tail: '' };
    if (body) return { text: `${v} ${body}`, tail: '' };
  }
  if (base?.t === 'fence') {
    if (NORM.has(base.open)) return { text: speakNorm(base, n.sub, n.sup), tail: 'group' };
    const isBar = BAR.has(base.close) && base.open === '.';
    if (isBar) return { text: `${speakList(base.items)}, evaluated at ${speakList(n.sub ?? [])}`, tail: 'group' };
    if (n.sub && hasRelation(n.sub)) {
      return { text: `${/\{|lbrace/.test(base.open) ? '' : 'the sequence '}${speakFence(base, false)}, for ${speakList(n.sub)}${n.sup ? ` to ${speakList(n.sup)}` : ''}`, tail: 'group' };
    }
  }
  if (v === '|' && n.sub) return { text: `, evaluated at ${speakList(n.sub)}`, tail: 'group' };
  if (v === 'bbR') {
    if (/^(\+|>0|\+\+)$/.test(plain(n.sub ?? n.sup))) return { text: 'the positive reals', tail: '' };
    const shape = n.sup?.length === 1 && n.sup[0].t === 'fence' ? splitAt(n.sup[0].items, [',']) : [];
    if (shape.length > 1) return { text: `R to the ${shape.map((p) => speakList(p)).join(' by ')}`, tail: '' };
    if (n.sup) return { text: `R to the ${speakList(n.sup, false, true)}`, tail: '' };
  }
  if (/^bb[NZCQ]$/.test(v) && n.sup) return { text: `${v[2]} ${speakSup(n.sup, base)}`, tail: '' };

  // T_μ^ν: both are indices, and neither is a power
  if (isLetter(base ?? undefined) && n.sub && n.sup && [...n.sub, ...n.sup].every((x) => TENSOR_INDEX.test(val(x)))) {
    return { text: [base as Node, ...n.sub, ...n.sup].map((x) => speakList([x])).join(' '), tail: '' };
  }

  const isMatrix = base?.t === 'rows' || (base?.t === 'fence' && base.items.length === 1 && base.items[0].t === 'rows');
  const action = isMatrix && n.sup && !n.sub ? speakSup(n.sup, base) : '';
  if (action === 'transpose' || action === 'inverse') return { text: `the ${action} of ${speakList([base as Node])}`, tail: 'group' };

  const ordinal = plain(n.sup);
  if (base?.t === 'text' && base.v.trim() === 'Cl' && /^[-−]$/.test(ordinal) && !n.sub) return { text: 'chloride', tail: '' };
  let text = FUNCTIONS[v] ?? (base?.t === 'text' && n.sup && /^\d?[+\-−]$/.test(plain(n.sup)) ? ELEMENTS[base.v.trim()] : undefined) ?? (base ? (base.t === 'fence' ? speakFence(base, isAdditive(base.items)) : /^(cal|bb)[A-Z\d]$/.test(v) ? v.slice(-1) : speakList([base])) : '');
  if (/^(th|st|nd|rd)$/.test(ordinal) && text) return { text: /\d$/.test(text) ? text + ordinal : `${text}-${ordinal}`, tail: '' };
  const isLong = base?.t === 'group' ? isAdditive(base.items) || wordCount(text) > 6 : base?.t === 'frac';
  if (isLong) text = `the quantity ${text}`;
  let tail: Tail = base?.t === 'fence' && n.sup ? 'group' : '';
  if (n.sub) {
    // Chemical formulas: "CH2", "EO8"
    const formula = base?.t === 'text' && /^(?:[A-Z][a-z]?){2,}$/.test(base.v.trim()) && /^\d+$/.test(plain(n.sub));
    const said = formula ? plain(n.sub) : speakSub(n.sub, v);
    text += `${isLong ? ',' : ''} ${said}`;
    if (/ (plus|minus|to|over|comma) |,/.test(said)) tail ||= 'loose';
  }
  if (n.sup) {
    const said = speakSup(n.sup, base, !!n.sub);
    const isGroup = base?.t === 'fence' && base.items.length > 0 && (wordCount(text) > 3 || (base.items.length > 1 && !isSignedNumber(base.items)));
    if (isGroup && !/prime$/.test(said) && (/,/.test(text) || !/^the /.test(text))) text += `, all ${said === 'transpose' ? 'transposed' : said}`;
    else text += `${(isGroup && (!/prime$/.test(said) || /(?:squared|cubed)$|\bplus\b|\bminus\b/.test(text))) || isLong || (tail === 'loose' && /^to the/.test(said)) ? ',' : ''} ${said}`;
    if (/^(to the|superscript) (?!negative [\d.]+$)\S+ \S/.test(said)) tail ||= 'loose';
  }
  return { text: text.trim(), tail };
}

/** Whether what follows "∼" is something to draw from: p, π(·|s), 𝒩(0, 1), Uniform, a data set 𝒟. */
function isDistribution(next: Node | undefined, after: Node | undefined): boolean {
  if (!next) return false;
  if (next.t === 'text') return next.v.trim().length > 2;
  if ([next, after].some((n) => /^(?:cal|bb)[A-Z]$/.test(val(rootLetter(n))))) return true;
  // q^{-2} is a size and no distribution
  const isPower = next.t === 'script' && !!next.sup?.some((n) => n.t === 'num');
  if (!isPower && /^(?:[pqPQD]|pi|rho|mu|[πρμ])$/.test(val(rootLetter(next)))) return true;
  return after?.t === 'fence' && after.items.some((n) => isDot(n) || /^(?:\||mid)$/.test(val(n)) || val(n) === ',');
}

/** Words for a relation. `terse` drops the verb, for "the sum over t greater than 1". */
function speakRelation(v: string, next: Node | undefined, after: Node | undefined, terse: boolean, first: boolean, chained: boolean): string {
  const number = next?.t === 'num' || (next?.t === 'script' && next.base?.t === 'num');
  if (isTilde({ t: 'cmd', v })) {
    // "a ∝ b ∼ c" compares sizes, it does not sample
    const named = [next, after].some((n) => /^cal[NU]$/.test(val(n)));
    if (number || (chained && !named) || !(terse || isDistribution(next, after))) return terse || first ? 'about' : 'is about';
    return terse ? 'drawn from' : 'is drawn from';
  }
  const said = RELATIONS[v];
  return terse || (first && number) ? said.replace(/^is /, '') : said;
}

/** Whether × reads "by" (512 by 512, n by d) and not "times" (5 times 10 to the 3). */
function readsAsBy(items: Node[], at: number, dims: boolean): boolean {
  if (dims) return true;
  const chain: Node[] = [];
  let i = at;
  while (i > 1 && isTimes(items[i - 2])) i -= 2;
  if (!items[i - 1]) return false;
  const before = items[i - 2];
  for (chain.push(items[i - 1]); isTimes(items[i]) && items[i + 1]; i += 2) chain.push(items[i + 1]);
  const after = items[i];
  if (chain.every((n) => isInteger(n))) return true;
  const alone = (n: Node | undefined) => !n || n.t === 'text' || n.t === 'break' || val(n) === ',' || val(n) === '.';
  return alone(before) && alone(after) && chain.every((n) => isInteger(n) || isLetter(n) || (n.t === 'script' && isLetter(n.base ?? undefined) && !n.sup) || (n.t === 'frac' && !isAdditive(n.a) && !isAdditive(n.b)));
}

const isPowerOfTen = (n: Node | undefined) => n?.t === 'script' && !!n.sup && (n.base?.t === 'num' || n.base?.t === 'text') && n.base.v.trim() === '10';

/** A bold letter, or one with an arrow or a hat, or a bracket that holds one. */
function isVector(n: Node | undefined): boolean {
  if (!n) return false;
  if (n.t === 'sym' || n.t === 'cmd') return !!n.bold;
  if (n.t === 'accent') return /^(?:vec|overrightarrow|hat|widehat)$/.test(n.v) || n.a.some(isVector);
  if (n.t === 'script') return !n.sup && isVector(n.base ?? undefined);
  return (n.t === 'fence' || n.t === 'group') && n.items.some(isVector);
}

/** Whether the dot at `at` is a dot product and not a multiplication: k · x, t̂ · t̂, E · dl. */
function isDotProduct(items: Node[], at: number, inIntegral: boolean): boolean {
  const [before, next, after] = [items[at - 1], items[at + 1], items[at + 2]];
  if (isNabla(next)) return true;
  if (val(next) === 'd' && (isVector(after) || (inIntegral && /^[lrsxASR]$/.test(val(rootLetter(after)))))) return true;
  return isVector(before) && isVector(next);
}

function isOperand(n: Node): boolean {
  if (n.t === 'text' || n.t === 'break' || n.t === 'label') return false;
  if (n.t === 'sym' || n.t === 'cmd') return isLetter(n) || !!(BIG[n.v] || FUNCTIONS[n.v] || OPERATORS[n.v] || GREEK[n.v] || /^(bb|cal)./.test(n.v) || /^(nabla|partial)$/.test(n.v));
  if (n.t === 'script') return !!n.base && (n.base.t === 'text' || isOperand(n.base));
  if (n.t === 'group') return n.items.length > 0 && isOperand(n.items[0]);
  return true;
}

/**
 * @param terse inside a subscript or limit, where "t > 1" is "t greater than 1"
 * @param dims inside an exponent of ℝ, where × is always "by"
 */
function speakList(items: Node[], terse = false, dims = false): string {
  const range = terse ? speakRange(items) : '';
  if (range) return range;
  let out = '';
  let prev = 'start' as Kind;
  let tail: Tail = '';
  let relations = 0;
  const hasIntegral = items.some((n) => /^(i{1,4}nt|oint|[∫∬∭∮])$/.test(val(n.t === 'script' ? n.base ?? undefined : n)));
  const mapping = items.some((n) => /^(to|rightarrow|→|mapsto|↦)$/.test(val(n)));

  const push = (s: string, k: Kind, nextTail: Tail = '', operand = false) => {
    if (!s) return;
    const last = out.slice(out.lastIndexOf(',') + 1);
    const isFactor = operand && (k === 'atom' || (k === 'op' && s.startsWith('the ')));
    if (tail && k === 'rel') out += !terse && (lastPhrase.includes(',') || wordCount(last) > 12) ? ',' : '';
    else if (tail === 'group' && isFactor) {
      const isLong = isCall || /,| (plus|minus|of) /.test(lastPhrase) || wordCount(lastPhrase) > 5;
      out += `${isLong ? ',' : ''}${/ (over|divided by) .*,/.test(lastPhrase) && !isCall && !lastPhrase.startsWith('the quantity') ? ' all' : ''} times`;
    } else if (tail && s !== 'by' && /^(bin|atom|op|prose)$/.test(k)) out += ',';
    // "beta times the sum over i", "log of the sum over i"
    else if (prev === 'atom' && isFactor && s.startsWith('the ')) out += ' times';
    else if (prev === 'op' && operand && s.startsWith('the ') && !/ of$/.test(out)) out += ' of';
    out += ` ${s}`;
    prev = k;
    tail = nextTail;
    lastPhrase = s;
    isCall = false;
  };
  let lastPhrase = '';
  let isCall = false;

  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    const next = items[i + 1];
    const v = val(n);
    const multiplies = isOperand(n);
    // "x_1, …, x_n" → "x sub 1 through x sub n"
    if (/^[,;]$/.test(v) && isDots(next)) {
      if (/^[,;]$/.test(val(items[i + 2])) && items[i + 3]) {
        push('through', 'bin');
        i += 2;
      } else {
        push(', and so on', 'punct');
        i++;
      }
      continue;
    }
    const nabla = n.t === 'script' ? n.base ?? undefined : n;
    if (isNabla(nabla) && items[i + 2] && (isDot(next) || isTimes(next)) && !(n.t === 'script' && plain(n.sup) === '2')) {
      const sup = n.t === 'script' && n.sup ? `${speakSup(n.sup, null).replace(/^to the (?=\D)/, '')} ` : '';
      const by = n.t === 'script' && n.sub ? ` with respect to ${speakList(n.sub)}` : '';
      const name = `the ${sup}${isDot(next) ? 'divergence' : 'curl'}${by} of`;
      const body = items[i + 2];
      // ∇·(D∇C) is said "the divergence of D grad C"
      if (body.t === 'fence') {
        const inside = speakList(body.items).replace(/(?<=[\p{L}\d]) times the gradient of /gu, ' grad ');
        push(`${name} ${inside}`, 'atom', 'group', true);
        i += 2;
      } else {
        push(name, 'op', '', true);
        i++;
      }
      continue;
    }
    // {}^{13}C is an isotope
    if (n.t === 'script' && !n.sub && (!n.base || (n.base.t === 'group' && n.base.items.length === 0)) && n.sup?.length === 1 && n.sup[0].t === 'num') {
      const isotope = sayIsotope(n.sup[0].v, next && 'v' in next ? next.v.trim() : '');
      if (isotope) {
        push(isotope, 'atom');
        i++;
        continue;
      }
    }
    const divergence = divergenceName(n);
    if (divergence) {
      if (next?.t === 'fence' && next.items.length > 0) {
        const sides = splitAt(next.items, ['‖']);
        const [from, to] = sides.length === 2 ? sides : splitAt(next.items, ['|', 'mid']);
        push(to ? `the ${divergence} divergence from ${speakList(from)} to ${speakList(to)}` : `the ${divergence} divergence of ${speakList(next.items)}`, 'atom', 'group', true);
        isCall = true;
        i++;
      } else push(`the ${divergence} divergence`, 'atom', '', true);
      continue;
    }
    // 𝒞𝒩(0, 1)
    if (/^(?:C|bbC)$/.test(v) && val(next) === 'calN' && items[i + 2]?.t === 'fence') {
      const said = speakDistribution('N', (items[i + 2] as { items: Node[] }).items);
      if (said) {
        push(said.replace('a normal', 'a complex normal'), 'atom', 'group', true);
        i += 2;
        continue;
      }
    }
    if (next?.t === 'fence' && next.open === '(' && (/^cal[NU]$/.test(v) || (v === 'N' && isTilde(items[i - 1])))) {
      const said = speakDistribution(v.slice(-1), next.items);
      if (said) {
        push(said, 'atom', 'group', true);
        i++;
        continue;
      }
    }
    if (plain([n]) === 'Uniform' && next?.t === 'fence') {
      const range = splitAt(next.items, [',']);
      push(range.length === 2 ? `a uniform distribution from ${speakList(range[0])} to ${speakList(range[1])}` : `a uniform distribution over ${speakList(next.items)}`, 'atom', 'group');
      i++;
      continue;
    }

    switch (n.t) {
      case 'break':
        // A wide space around "=" or "+" is layout, not a pause
        if (!/^(rel|bin|op|prose)$/.test(prev) && !RELATIONS[val(next)]) push(',', 'punct');
        relations = 0;
        continue;
      case 'num': {
        const named = val(next) === '/' && items[i + 2]?.t === 'num' ? NAMED_FRACTIONS[`${n.v}/${(items[i + 2] as { v: string }).v}`] : '';
        if (named) {
          push(named, 'atom', '', true);
          i += 2;
          continue;
        }
        const scale = /^[MB]$/.test(val(next)) && (n.v.includes('.') || Number(n.v.replace(/,/g, '')) >= 10) && (!items[i + 2] || !isOperand(items[i + 2])) && !isSign(items[i - 1]);
        push(scale ? `${n.v} ${val(next) === 'M' ? 'million' : 'billion'}` : n.v.replace(/^\./, '0.'), 'atom', '', true);
        if (scale) i++;
        continue;
      }
      case 'text': {
        if (next?.t === 'fence' && FUNCTIONS[n.v.trim()] && looksLikeCall(n, next)) {
          push(FUNCTIONS[n.v.trim()], 'atom', '', true);
          continue;
        }
        // "Tr ε" without brackets
        if (/^(?:[tT]r|det|rank|log|ln|exp|sin|cos|tan)$/.test(n.v.trim()) && next && next.t !== 'fence' && isOperand(next)) {
          push(`${FUNCTIONS[n.v.trim()]} of`, 'op', '', true);
          continue;
        }
        const isProse = /\S\s+\S|\s$|^(if|when|whenever|where|while|unless|and|or|for|with|by|as|then|otherwise)$/.test(n.v);
        if (isProse) relations = 0;
        const said = speakWord(n.v);
        push(/^\s*[([]/.test(n.v) && out ? `, ${said.replace(/^,\s*/, '')}` : said, isProse ? 'prose' : 'atom');
        continue;
      }
      case 'group':
        push(speakList(n.items, terse, dims), 'atom', isAdditive(n.items) ? 'group' : '', multiplies);
        continue;
      case 'label': {
        const said = speakList(n.a);
        push(!said ? '' : /^(equals|is )/.test(said) ? `, which ${said},` : `, labeled ${said},`, 'punct');
        prev = 'atom';
        continue;
      }
      case 'accent':
        push(`${speakList(n.a)} ${ACCENTS[n.v]}`.trim(), 'atom', '', true);
        continue;
      case 'sqrt': {
        const degree = n.n ? speakList(n.n) : '';
        const root = !degree ? 'the square root of' : degree === '3' ? 'the cube root of' : `the ${degree}${/\d$/.test(degree) ? 'th' : '-th'} root of`;
        push(`${root} ${speakList(n.a)}`, 'atom', 'group', true);
        continue;
      }
      case 'frac': {
        if (n.binom) {
          push(`${speakList(n.a)} choose ${speakList(n.b)}`, 'atom', 'group', true);
          continue;
        }
        const derivative = speakDerivative(n.a, n.b);
        const said = derivative ?? speakFraction(n.a, n.b, isSign(items[i - 1]) && i > 1);
        if (tail) tail = 'group';
        else if (prev === 'atom' && !said.startsWith('the ')) out += ' times';
        push(said, / of$/.test(said) ? 'op' : 'atom', / of$/.test(said) || /^(one|two|three) /.test(said) ? '' : 'group', true);
        continue;
      }
      case 'script': {
        // The PDF reader turns \alpha_{C}^{min} into \alpha\min_{C}: with nothing to minimise, it is a label
        if (prev === 'atom' && n.sub && !n.sup && /^(min|max)$/.test(val(n.base ?? undefined)) && (!next || next.t === 'break' || !!RELATIONS[val(next)] || /^[,;/]$/.test(val(next)))) {
          tail = '';
          push(`${speakSub(n.sub, '')} superscript ${val(n.base ?? undefined)}`, 'atom', 'loose');
          continue;
        }
        const operator = speakOperator(n);
        if (operator) {
          push(operator, 'op', '', true);
          continue;
        }
        // f(x)^2: the power belongs to the value, so the call is spoken first
        if (n.base?.t === 'fence' && n.sup && !n.sub && looksLikeCall(items[i - 1], n.base)) {
          tail = '';
          push(`${/ of$/.test(out) ? '' : 'of '}${speakList(n.base.items)}, ${speakSup(n.sup, n.base)}`, 'atom', 'group');
          isCall = true;
          continue;
        }
        const said = speakScript(n, prev === 'atom');
        if (FUNCTIONS[val(n.base ?? undefined)] && next && next.t !== 'fence' && isOperand(next)) {
          push(`${said.text} of`, 'op', '', true);
          continue;
        }
        push(val(items[i - 1]) === '/' ? asDivisor(said.text) : said.text, /^, evaluated/.test(said.text) ? 'punct' : 'atom', said.tail, multiplies);
        continue;
      }
      case 'rows':
        push(speakRows(n, terse), 'atom', 'group', true);
        continue;
      case 'fence': {
        const before = items[i - 1];
        const callee = rootLetter(before);
        if (looksLikeCall(before, n)) {
          if (n.items.length === 1 && isDot(n.items[0])) {
            if (/^bb[1I]$/.test(val(callee))) out += ' function';
            continue;
          }
          const name = callee?.t === 'text' ? callee.v : val(callee);
          const inner = speakArguments(name, n.items);
          if (!inner) continue;
          const that = /^(Pr|bb[PI1])$/.test(name) && hasRelation(n.items) && !/ of$/.test(out);
          const joiner = / of$/.test(out) ? '' : that ? 'that ' : 'of ';
          tail = '';
          const said = `${joiner}${inner}`;
          push(said, 'atom', 'group');
          isCall = true;
          continue;
        }
        if (out && n.open === '(' && isCondition(val(callee), n.items)) {
          tail = '';
          push(`, for ${speakList(n.items, true)}`, 'punct');
          continue;
        }
        // SSM(A, B, C)(x): the result of one call is applied to the next arguments
        if (isCall && n.open === '(' && n.items.every((x) => val(x) === ',' || (x.t !== 'fence' && isLetter(rootLetter(x))))) {
          push(`, applied to ${speakList(n.items)}`, 'atom', 'group');
          continue;
        }
        if (n.open === '[' && before && isLetter(rootLetter(before)) && n.items.length === 1 && n.close) {
          push(`at ${speakList(n.items)}`, 'atom', 'loose');
          continue;
        }
        const acted = prev === 'atom' || prev === 'bin' || prev === 'op' || (!!next && (isOperand(next) || /^[/*]$|^(cdot|times|⋅|·|×)$/.test(val(next))));
        const said = speakFence(n, acted);
        push(said, 'atom', isAdditive(n.items) || /^the |, /.test(said) ? 'group' : '', true);
        isCall = false;
        continue;
      }
    }

    // "x sub i, plus 1" is not x with the index i + 1
    if (/^[+\-−]$/.test(v) && !tail && prev === 'atom' && items[i - 1]?.t === 'script' && (items[i - 1] as { sub?: Node[]; sup?: Node[] }).sub && !(items[i - 1] as { sup?: Node[] }).sup && (next?.t === 'num' || /^[i-nt]$/.test(val(next))) && !(items[i + 2] && (isOperand(items[i + 2]) || isDot(items[i + 2]) || isTimes(items[i + 2])))) tail = 'loose';
    if (isDots(n)) push(prev === 'start' || prev === 'punct' ? 'and so on' : 'dot dot dot', 'atom');
    else if (/^[-−–]$/.test(v)) {
      const range = items[i - 1]?.t === 'num' && next?.t === 'num' && (v === '–' || (i === 1 && items.length === 4 && /^(times|×|%)$/.test(val(items[3]))));
      const powers = isPowerOfTen(items[i - 1]) && isPowerOfTen(next) && (v === '–' || items.length === 3);
      push(range || powers || isRange(items, i) ? 'to' : prev === 'atom' || prev === 'prose' ? 'minus' : 'negative', 'bin');
    } else if (prev === 'atom' && /^(min|max)$/.test(v) && (!next || !isOperand(next))) push(v, 'atom');
    else if (v === '|' || v === 'mid') push('given', 'rel');
    else if (v === '‖') push('relative to', 'rel');
    else if (v === ':' && val(next) === '=') {
      push('is defined as', 'rel');
      i++;
    } else if (v === ':') {
      if (mapping && relations === 0 && !terse) push('from', 'rel');
      else if (terse || [items[i - 1], next].every((x) => x?.t === 'num' || isLetter(x))) push('to', 'bin');
      else push(',', 'punct');
    } else if (BIG[v] || OPERATORS[v]) push(`${BIG[v] ?? OPERATORS[v]} of`, 'op', '', true);
    else if (FUNCTIONS[v]) push((/^the /.test(FUNCTIONS[v]) && next?.t !== 'fence') || next?.t === 'frac' ? `${FUNCTIONS[v]} of` : FUNCTIONS[v], next?.t === 'fence' ? 'atom' : 'op', '', true);
    else if (isNabla(n)) push(isDot(items[i - 1]) ? 'grad' : 'the gradient of', isDot(items[i - 1]) ? 'atom' : 'op', '', true);
    else if (v === 'partial' || v === '∂') push('partial', 'op', '', true);
    else if (v === 'E' && next?.t === 'fence' && next.open === '[') push(BB.bbE, 'atom', '', true);
    else if (next?.t === 'fence' && (/^bb[RNZCQ]$/.test(v) || isPlainLetterV(v, next))) push(v[2], 'atom', '', true);
    else if (BB[v]) push(BB[v] + (/^bb[EPV]$/.test(v) && next && next.t !== 'fence' ? ' of' : ''), 'atom', '', true);
    else if (/^(bb|cal)./.test(v)) push(v.replace(/^(bb|cal)/, ''), 'atom', '', true);
    else if (/^not /.test(v)) {
      const positive = RELATIONS[v.slice(4)] ?? '';
      push(positive.startsWith('is ') ? positive.replace('is ', 'is not ') : `not ${positive === 'equals' ? 'equal to' : positive}`.trim(), 'rel');
    } else if (RELATIONS[v]) {
      if (mapping && /^(to|rightarrow|→)$/.test(v) && / from /.test(` ${out} `)) {
        push('to', 'rel');
        continue;
      }
      const said = speakRelation(v, next, items[i + 2], terse, prev === 'start' || prev === 'prose', relations > 0);
      // a ∝ b ≈ c: "a is proportional to b, which is approximately c"
      push(relations > 0 && said.startsWith('is ') && !out.endsWith(',') ? `, which ${said}` : said, 'rel');
      relations++;
    } else if (isTimes(n) && next && prev === 'atom' && readsAsBy(items, i, dims)) push('by', 'bin');
    else if (isDot(n) && (!next || val(next) === '|' || val(next) === 'mid' || val(next) === ',') && (prev === 'start' || prev === 'punct')) push('dot', 'atom');
    else if (/^(circ|∘)$/.test(v) && [items[i - 1], next].some((x) => x?.t === 'fence' || (x?.t === 'script' && /^(T|top|⊤)$/.test(plain(x.sup))))) push('element-wise times', 'bin');
    // h*/γ, and X ≃ *, a point
    else if (/^[*∗]$/.test(v) && (prev !== 'atom' || !next || !isOperand(next))) push('star', 'atom');
    else if (isDot(n) && isDotProduct(items, i, hasIntegral)) {
      tail = tail === 'group' ? 'loose' : tail;
      push('dot', 'bin');
    } else if (BINARY[v]) push(BINARY[v], 'bin');
    else if (WORDS[v]) push(WORDS[v], v === '&' ? 'bin' : /^(forall|exists|∀|∃|neg|lnot|¬|#|surd)$/.test(v) ? 'op' : 'atom');
    else if (GREEK[v]) push(GREEK[v], 'atom', '', true);
    else if (GREEK_CMDS.has(v)) push(v === 'varpi' ? v : v.replace(/^var/, ''), 'atom', '', true);
    else if (v === ',' || v === ';') {
      push(',', 'punct');
      relations = 0;
    } else if (v === '!') push('factorial', 'atom');
    else if (v === '.' || v === '?') push(v, 'punct');
    else if (n.t === 'sym' && /[\p{L}\p{N}]/u.test(v)) {
      const isDifferential = hasIntegral && v === 'd' && isLetter(rootLetter(next));
      if (isDifferential && tail) tail = 'loose';
      push(v, 'atom', '', multiplies && !isDifferential);
    }
  }
  return tidy(out);
}

function tidy(s: string): string {
  return s
    .replace(/\bnegative the\b/g, 'minus the')
    .replace(/\bof of\b/g, 'of')
    .replace(/ of(?=\s*(?:[,;.]|(?:equals|is|over|plus|times)\b|$))/g, '')
    .replace(/\s+([,;.?])/g, '$1')
    .replace(/,(\s*,)+/g, ',')
    .replace(/,\s*([.;])/g, '$1')
    .replace(/([.;?])\s*,/g, '$1')
    .replace(/,(?=[^\s\d])/g, ', ')
    .replace(/^[,;.\s]+(?!\d)/, '')
    .replace(/[,;\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Symbols that authors put alone between dollar signs, mostly in captions and tables. */
const ALONE: Record<string, string> = {
  '\\sim': 'approximately', '\\approx': 'approximately', '-': 'minus', '+': 'plus', '*': 'star', '\\ast': 'star', '\\star': 'star',
  '\\ell_2': 'L2', '\\ell_{2}': 'L2', '\\ell_1': 'L1', '\\ell_{1}': 'L1', '\\cdot': 'dot', '\\bullet': '', '\\rightleftharpoons': 'in equilibrium with', '|': 'bar', '/': 'slash', '\\circ': 'circle', '<': 'less than', '>': 'greater than',
};

// A name from the paper, such as "constructor", must not find what every object inherits
for (const table of [GREEK, RELATIONS, BINARY, WORDS, BIG, OPERATORS, FUNCTIONS, ACCENTS, MACROS, BB, ABBREVIATIONS, DERIVATIVE_ORDER, ALONE, ELEMENTS]) Object.setPrototypeOf(table, null);

/** Speaks a TeX expression. Returns an empty string when there is nothing to say. */
/** An arrow that landed on a bracket or a sign, and a prime that shares its place with a power: "u^{'2}" */
function settle(tex: string): string {
  return tex
    // Directions, not relations: "I_⊥" and "I_∥"
    .replace(/_\s*(?:\{\s*(?:\\perp|⊥|\\bot)\s*\}|\\perp(?![a-zA-Z]))/g, '_{\\text{perpendicular}}')
    .replace(/([_^])\s*(?:\{\s*(?:\\parallel|∥|\\\||\|\|)\s*\}|\\parallel(?![a-zA-Z]))/g, '$1{\\text{parallel}}')
    .replace(/\\(?:vec|hat|tilde|dot|bar)\{\s*([^\p{L}\d\\{}\s]{1,2})\s*\}/gu, '$1')
    .replace(/([a-zA-Z]|\})\s*\^\s*\{\s*(?:'|\\prime(?![a-zA-Z]))\s*(\d)\s*\}/g, "$1'^{$2}");
}

export function texToSpeech(tex: string): string {
  const src = plainSigns(String(tex || '')).trim().replace(/^\$+([\s\S]*?)(?<!\\)\$+$/, '$1');
  const alone = ALONE[src.replace(/^\{(.*)\}$/, '$1')];
  if (alone !== undefined) return alone;
  // Three single dots written by hand mean an ellipsis
  const tokens = tokenize(sayTexUnits(settle(src)).replace(/(?:\.\s*){3}|(?:\\cdot\s*){3}/g, '\\ldots '));
  labelT = SUB_T.test(src) && !TRANSPOSED.test(src);
  try {
    return speakList(new Parser(tokens).list(() => false));
  } catch {
    // Only absurdly deep nesting gets here; the letters and numbers are still worth hearing
    return tokens.filter((t) => /^[a-zA-Z\d][\d.,]*$/.test(t)).slice(0, 200).join(' ');
  }
}
