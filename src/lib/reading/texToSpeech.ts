/**
 * Turns TeX into the words a researcher would say aloud.
 *
 * It works without an AI key, so every equation whose TeX is known can be spoken.
 * `texToSpeech` never returns TeX syntax: unknown commands are dropped, not spelled out.
 */

type Node =
  | { t: 'sym'; v: string }
  | { t: 'num'; v: string }
  | { t: 'cmd'; v: string }
  | { t: 'text'; v: string }
  | { t: 'group'; items: Node[] }
  | { t: 'frac'; a: Node[]; b: Node[]; binom?: boolean }
  | { t: 'sqrt'; a: Node[]; n?: Node[] }
  | { t: 'accent'; v: string; a: Node[] }
  | { t: 'fence'; open: string; close: string; items: Node[] }
  | { t: 'script'; base: Node | null; sub?: Node[]; sup?: Node[] }
  | { t: 'rows'; env: string; rows: Node[][][] }
  | { t: 'break' };

const GREEK: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta',
  θ: 'theta', ϑ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi',
  π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi',
  ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi',
  Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega', ℓ: 'ell', '∇': 'grad', '∂': 'partial',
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
  '∼': 'is distributed as', sim: 'is distributed as', '~': 'is distributed as',
  '∝': 'is proportional to', propto: 'is proportional to',
  '∈': 'in', in: 'in', '∉': 'not in', notin: 'not in', '⊂': 'a subset of', subset: 'a subset of',
  '⊆': 'a subset of', subseteq: 'a subset of', supset: 'a superset of',
  '→': 'goes to', to: 'goes to', rightarrow: 'goes to', longrightarrow: 'goes to',
  '←': 'is set to', leftarrow: 'is set to', gets: 'is set to', '↦': 'maps to', mapsto: 'maps to',
  '⇒': 'which implies', Rightarrow: 'which implies', implies: 'which implies', Longrightarrow: 'which implies',
  '⟹': 'which implies', '⇔': 'if and only if', iff: 'if and only if', Leftrightarrow: 'if and only if',
  '≻': 'is preferred to', succ: 'is preferred to', '⪰': 'is at least as good as', succeq: 'is at least as good as',
  '≺': 'precedes', prec: 'precedes', perp: 'is independent of', '⊥': 'is independent of',
  lesssim: 'is roughly at most', gtrsim: 'is roughly at least',
};
const BINARY: Record<string, string> = {
  '+': 'plus', '±': 'plus or minus', pm: 'plus or minus', mp: 'minus or plus',
  '×': 'times', times: 'times', '·': 'times', '⋅': 'times', cdot: 'times', '∗': 'times', '*': 'times', ast: 'times',
  '∘': 'composed with', circ: 'composed with', '⊙': 'element-wise times', odot: 'element-wise times',
  '⊗': 'tensor', otimes: 'tensor', '⊕': 'direct sum', oplus: 'direct sum', '÷': 'divided by', div: 'divided by',
  '∪': 'union', cup: 'union', '∩': 'intersect', cap: 'intersect', setminus: 'without', '∖': 'without',
  '∧': 'and', wedge: 'and', land: 'and', '∨': 'or', vee: 'or', lor: 'or', '/': 'over',
};
const WORDS: Record<string, string> = {
  infty: 'infinity', '∞': 'infinity', forall: 'for all', '∀': 'for all', exists: 'there exists', '∃': 'there exists',
  emptyset: 'the empty set', '∅': 'the empty set', hbar: 'h bar', '%': 'percent', '°': 'degrees', degree: 'degrees',
  neg: 'not', '¬': 'not', Re: 'the real part of', Im: 'the imaginary part of', prime: 'prime', top: 'T', '⊤': 'T',
  therefore: 'therefore', dagger: 'dagger', '#': 'the number of', '&': 'and', '$': 'dollars', bot: 'bottom', checkmark: 'yes',
};
const BIG: Record<string, string> = {
  sum: 'the sum', '∑': 'the sum', prod: 'the product', '∏': 'the product', int: 'the integral', '∫': 'the integral',
  iint: 'the double integral', oint: 'the contour integral', bigcup: 'the union', bigcap: 'the intersection',
};
const OPERATORS: Record<string, string> = {
  min: 'the minimum', max: 'the maximum', argmin: 'the arg min', argmax: 'the arg max', sup: 'the supremum',
  inf: 'the infimum', lim: 'the limit',
};
const FUNCTIONS: Record<string, string> = {
  log: 'log', ln: 'natural log', exp: 'the exponential', sin: 'sine', cos: 'cosine', tan: 'tangent', tanh: 'tanh',
  sinh: 'sinh', cosh: 'cosh', det: 'the determinant', dim: 'the dimension', Pr: 'the probability', deg: 'degree',
  ker: 'the kernel', gcd: 'the greatest common divisor', arctan: 'arc tangent',
};
const ACCENTS: Record<string, string> = {
  hat: 'hat', widehat: 'hat', bar: 'bar', overline: 'bar', tilde: 'tilde', widetilde: 'tilde', dot: 'dot',
  ddot: 'double dot', vec: '', check: 'check', breve: 'breve', acute: '', grave: '', underline: '',
};
const STYLE_WITH_ARG = new Set([
  'mathbf', 'mathrm', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathscr', 'mathfrak', 'mathbb', 'boldsymbol', 'bm',
  'pmb', 'mathnormal', 'operatorname', 'operatorname*', 'mathop', 'mathbin', 'mathrel', 'mathord', 'boxed', 'mbox',
  'overbrace', 'underbrace', 'smash', 'phantom', 'textcolor', 'color', 'ensuremath', 'emph', 'hbox',
]);
const TEXT_CMDS = new Set(['text', 'textrm', 'textbf', 'textit', 'texttt', 'textsc', 'textsf', 'textnormal', 'textup', 'textsl', 'textmd', 'mbox', 'hbox']);
const SPACES = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad', 'hspace', 'vspace', 'hskip', 'kern', 'thinspace', 'enspace', 'nobreakspace', 'space', 'mskip']);
const IGNORED = new Set([
  'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits', 'nonumber', 'notag', 'big', 'Big',
  'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr', 'bigm', 'Bigm', 'left', 'right',
  'middle', 'bf', 'rm', 'it', 'cal', 'sf', 'tt', 'em', 'normalfont', 'small', 'footnotesize', 'scriptsize', 'tiny', 'normalsize', 'large', 'strut', 'hfill', 'centering', 'bfseries', 'itshape', 'boldmath', 'relax', 'protect', 'hline', 'allowbreak', 'break', 'unboldmath', 'par', 'noindent',
]);

function tokenize(src: string): string[] {
  return src.replace(/(^|[^\\])%[^\n]*\n/g, '$1').match(/\\[a-zA-Z]+\*?|\\[^a-zA-Z]|\d+(?:[.,]\d+)*|:=|\s+|[\s\S]/gu) || [];
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '\\{': '\\}', '\\lbrace': '\\}', '\\langle': '\\rangle', '⟨': '⟩', '\\lfloor': '\\rfloor', '\\lceil': '\\rceil', '⌊': '⌋', '⌈': '⌉' };
const CLOSE = new Set([')', ']', '\\}', '\\rbrace', '\\rangle', '⟩', '\\rfloor', '\\rceil', '⌋', '⌉']);
const NORM = new Set(['\\|', '\\Vert', '‖', '∥', '\\lVert', '\\rVert', '\\parallel']);
const BAR = new Set(['|', '\\vert', '\\mid', '∣', '\\lvert', '\\rvert']);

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
    const out: Node[] = [];
    for (;;) {
      const tok = this.peek();
      if (tok === undefined || stop(tok)) break;
      const before = this.p;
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
        out.push({ t: 'script', base: last, sup: [{ t: 'cmd', v: 'prime' }] });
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

  private fence(open: string, close: string, sized: boolean): Node {
    const isBar = BAR.has(open) || NORM.has(open);
    let items: Node[];
    if (sized) {
      items = this.list((x) => x === '\\right');
      this.p++;
      const c = this.peek();
      this.p++;
      return { t: 'fence', open, close: c ?? '', items };
    }
    items = this.list((x) => (isBar ? BAR.has(x) || NORM.has(x) : CLOSE.has(x)) || x === '}' || x === '\\right' || x === '&' || x === '\\\\' || x === '\\end');
    const c = this.peek();
    if (c !== undefined && (isBar ? BAR.has(c) || NORM.has(c) : CLOSE.has(c))) this.p++;
    return { t: 'fence', open, close: c ?? close, items };
  }

  /** `|a|` opens a pair only when a matching bar follows in the same group; `p(y|x)` has none. */
  private barOpens(tok: string): boolean {
    const set = NORM.has(tok) ? NORM : BAR;
    if (tok === '\\mid') return false;
    let depth = 0;
    for (let i = this.p + 1; i < this.k.length; i++) {
      const x = this.k[i];
      if (x === '{' || x === '(' || x === '[' || x === '\\{') depth++;
      else if (x === '}' || CLOSE.has(x)) {
        if (--depth < 0) return false;
      } else if (depth === 0 && set.has(x)) return true;
    }
    return false;
  }

  private environment(env: string): Node {
    if (/^(array|tabular)/.test(env)) this.rawArg();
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
    if (/^\d/.test(tok)) return { t: 'num', v: tok };
    if (NORM.has(tok) || BAR.has(tok)) {
      this.p--;
      const opens = this.barOpens(tok);
      this.p++;
      return opens ? this.fence(tok, tok, false) : { t: 'sym', v: NORM.has(tok) ? '‖' : '|' };
    }
    if (OPEN[tok]) return this.fence(tok, OPEN[tok], false);
    if (tok[0] !== '\\') return tok === '~' ? null : tok === '&' ? null : { t: 'sym', v: tok };
    const name = tok.slice(1);
    if (name === '\\' || name === 'newline') return { t: 'break' };
    if (SPACES.has(name)) {
      if (/^(h|v)space\*?$/.test(name)) this.rawArg();
      return /quad/.test(name) ? { t: 'break' } : null;
    }
    if (name === 'left') {
      const open = this.peek();
      this.p++;
      return this.fence(open ?? '', '', true);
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
      const v = n && 'v' in n ? n.v : '';
      return { t: 'cmd', v: v === '=' ? 'neq' : v === 'in' || v === '∈' ? 'notin' : 'neg' };
    }
    if (TEXT_CMDS.has(name)) return { t: 'text', v: this.rawArg().replace(/\$/g, '').replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}~\\]/g, ' ') };
    if (name === 'begin') return this.environment(this.rawArg());
    if (name === 'stackrel' || name === 'overset' || name === 'underset') {
      const over = this.arg();
      const base = this.arg();
      return { t: 'script', base: { t: 'group', items: base }, ...(name === 'underset' ? { sub: over } : {}) };
    }
    if (name === 'substack') return this.arg();
    if (name === 'label' || name === 'tag' || name === 'tag*' || name === 'ref' || name === 'eqref' || name === 'cite' || name === 'color' || name === 'phantom' || name === 'hphantom' || name === 'vphantom') {
      this.rawArg();
      return null;
    }
    if (name === 'textcolor') {
      this.rawArg();
      return this.arg();
    }
    if (STYLE_WITH_ARG.has(name)) {
      let a = this.arg();
      // \mathrm{head_{1}}: the letters before a script belong to one word
      const lead = a.findIndex((n) => n.t === 'script');
      const scripted = lead > 0 ? (a[lead] as Extract<Node, { t: 'script' }>) : null;
      if (scripted?.base && a.slice(0, lead).concat(scripted.base).every((n) => n.t === 'sym' && /[a-zA-Z]/.test(n.v))) {
        const word = a.slice(0, lead).concat(scripted.base).map((n) => ('v' in n ? n.v : '')).join('');
        a = [{ ...scripted, base: { t: 'text', v: word } }, ...a.slice(lead + 1)];
      }
      if (/^operatorname|^mathop$/.test(name) || (a.length > 1 && a.every((n) => n.t === 'sym' && /[a-zA-Z*-]/.test(n.v)))) {
        const word = a.map((n) => ('v' in n ? n.v : '')).join('').replace(/\*$/, '');
        if (a.every((n) => 'v' in n)) return FUNCTIONS[word] || OPERATORS[word] ? { t: 'cmd', v: word } : { t: 'text', v: word };
      }
      if (name === 'mathbb' && a.length === 1 && a[0].t === 'sym') return { t: 'cmd', v: `bb${a[0].v}` };
      return a.length === 1 ? a[0] : { t: 'group', items: a };
    }
    if (name === '{' || name === '}') return { t: 'sym', v: name };
    return { t: 'cmd', v: name };
  }
}

const BB: Record<string, string> = {
  bbR: 'the reals', bbN: 'the natural numbers', bbZ: 'the integers', bbC: 'the complex numbers', bbQ: 'the rationals',
  bbE: 'the expected value', bbP: 'the probability', bb1: 'the indicator', bbI: 'the indicator', bbV: 'the variance',
};

type Kind = 'rel' | 'bin' | 'atom' | 'punct' | 'start';

function val(n: Node | undefined): string {
  return n && 'v' in n && (n.t === 'sym' || n.t === 'cmd') ? n.v : '';
}

/** Splits a camel-case or hyphenated operator name so a voice reads it as words. */
export function speakWord(word: string): string {
  return word
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSimple(items: Node[]): boolean {
  const real = items.filter((n) => n.t !== 'break');
  if (real.length === 1) {
    const n = real[0];
    if (n.t === 'group') return isSimple(n.items);
    if (n.t === 'script') return !n.base || isSimple([n.base]);
    return n.t !== 'frac' && n.t !== 'rows' && n.t !== 'fence';
  }
  // 2x, pos, 2i: short products read fine without brackets
  return real.length <= 3 && real.every((n) => n.t === 'num' || (n.t === 'sym' && /[\p{L}]/u.test(n.v)) || (n.t === 'cmd' && GREEK_CMDS.has(n.v)) || n.t === 'text') || real.every((n) => n.t === 'sym' && /[a-z_]/.test(n.v));
}

function speakSub(items: Node[], base = ''): string {
  if (items.length > 0 && items.every((n) => n.t === 'text' || (n.t === 'sym' && /[a-z]/i.test(n.v)))) {
    const word = items.map((n) => ('v' in n ? n.v : '')).join('').trim();
    const isWord = items.some((n) => n.t === 'text') || (word.length >= 4 && /[aeiou]/i.test(word));
    if (isWord) return /^[A-Z]{2,4}$/.test(word) ? word : speakWord(word);
    if (word.length > 1) return `sub ${word.split('').join(' ')}`;
  }
  return base === 'log' ? `base ${speakList(items)}` : `sub ${speakList(items)}`;
}

function speakSup(items: Node[]): string {
  const one = items.length === 1 ? items[0] : undefined;
  const v = val(one) || (one?.t === 'num' || one?.t === 'text' ? one.v : '');
  if (v === '2') return 'squared';
  if (v === '3') return 'cubed';
  if (v === 'T' || v === 'top' || v === '⊤' || v === 'intercal' || v === '⊺') return 'transpose';
  if (v === 'prime' || v === '′' || v === '∗' || v === '*' || v === 'ast' || v === 'star') return v === 'prime' || v === '′' ? 'prime' : 'star';
  if (v === 'dagger' || v === '†') return 'dagger';
  if (v === 'circ') return 'degrees';
  if (v === '+' || v === '-' || v === '−') return v === '+' ? 'plus' : 'minus';
  if (items.every((n) => val(n) === 'prime')) return items.length === 2 ? 'double prime' : 'prime';
  if (one?.t === 'fence') return `superscript ${speakList(one.items)}`;
  if (one?.t === 'text') return `superscript ${speakWord(one.v)}`;
  if (items.length === 2 && /^[-−]$/.test(val(items[0])) && items[1].t === 'num' && items[1].v === '1') return 'inverse';
  if (one?.t === 'sym' && /^[A-Z]$/.test(one.v)) return `superscript ${one.v}`;
  return `to the ${speakList(items)}`;
}

function speakScript(n: Extract<Node, { t: 'script' }>): string {
  const bv = val(n.base ?? undefined);
  if (BIG[bv]) return speakBig(BIG[bv], n.sub, n.sup);
  if (OPERATORS[bv]) return bv === 'lim' ? `the limit as ${speakList(n.sub ?? [])} of` : `${OPERATORS[bv]}${n.sub ? ` over ${speakList(n.sub)}` : ''} of`;
  if (bv === 'nabla' || bv === '∇') return n.sub ? `the gradient with respect to ${speakList(n.sub)} of` : 'the squared gradient of';
  if (bv === 'bbE' || bv === 'E') {
    if (n.sub && (bv === 'bbE' || n.sub.some((x) => /^(sim|∼)$/.test(val(x))))) return `the expected value over ${speakList(n.sub).replace(/is distributed as/g, 'drawn from')} of`;
  }
  if (bv === 'bbR' && n.sup) return `R to the ${speakList(n.sup).replace(/\btimes\b/g, 'by')}`;
  if (n.base?.t === 'fence' && NORM.has(n.base.open)) {
    const kind = n.sub ? `${speakList(n.sub)} norm` : 'norm';
    return `the ${n.sup ? (speakSup(n.sup) === 'squared' ? 'squared ' : '') : ''}${kind} of ${speakList(n.base.items)},`;
  }
  const fn = FUNCTIONS[bv];
  const base = fn ?? (n.base ? speakList([n.base]) : '');
  const complexBase = n.base && (n.base.t === 'frac' || (n.base.t === 'group' && !isSimple(n.base.items)));
  let out = complexBase ? `the quantity ${base},` : base;
  if (n.sub) out += ` ${speakSub(n.sub, bv)}`;
  if (n.sup) out += ` ${speakSup(n.sup)}`;
  return out.trim();
}

function speakBig(name: string, sub?: Node[], sup?: Node[]): string {
  const low = sub ? speakList(sub).replace(/\bequals\b/, 'equals') : '';
  if (sub && sup) {
    const hasRel = sub.some((n) => val(n) === '=');
    return hasRel ? `${name} from ${low} to ${speakList(sup)} of` : `${name} from ${low} to ${speakList(sup)} of`;
  }
  if (sub) return `${name} over ${low.replace(/ equals /, ' from ')} of`;
  return `${name} of`;
}

/** Whether `base ( … )` is a function call and not a product. */
function looksLikeCall(base: Node | undefined, fence: Extract<Node, { t: 'fence' }>): boolean {
  if (!base || !['(', '[', '\\{'].includes(fence.open)) return false;
  let b: Node = base;
  while (b.t === 'script' && b.base) b = b.base;
  if (b.t === 'accent') b = b.a[0] ?? b;
  if (b.t === 'text') return true;
  const v = val(b);
  if (/^bb[EPIV1]$/.test(v) || FUNCTIONS[v]) return true;
  const isLetter = (b.t === 'sym' && /^\p{L}$/u.test(b.v)) || (b.t === 'cmd' && GREEK_CMDS.has(v));
  if (!isLetter || fence.open !== '(') return false;
  if (fence.items.some((n) => val(n) === ',' || val(n) === '|' || val(n) === ';' || val(n) === '‖')) return true;
  const additive = fence.items.some((n, i) => i > 0 && /^[+\-−]$/.test(val(n)));
  return !additive || /^[fghpqFGLHVσϕφπ]$/.test(v) || /^(sigma|phi|varphi|pi|psi)$/.test(v);
}

function speakFence(n: Extract<Node, { t: 'fence' }>, prev: Kind, next: Node | undefined): string {
  const inner = speakList(n.items);
  if (NORM.has(n.open)) return `the norm of ${inner},`;
  if (BAR.has(n.open)) return `the absolute value of ${inner},`;
  if (/floor|⌊/.test(n.open)) return `the floor of ${inner},`;
  if (/ceil|⌈/.test(n.open)) return `the ceiling of ${inner},`;
  if (/\{|lbrace/.test(n.open)) return n.items[0]?.t === 'rows' ? inner : `the set ${inner},`;
  if (n.items.length === 1 && n.items[0].t === 'rows') return inner;
  const sum = !n.items.some((x) => val(x) === ',') && n.items.some((x, i) => i > 0 && /^([+\-−]|pm)$/.test(val(x)));
  const multiplied = prev === 'atom' || prev === 'bin' || (next !== undefined && (next.t !== 'sym' || /[\p{L}]/u.test(next.v)));
  return sum && multiplied ? `the quantity ${inner},` : inner;
}

function speakRows(n: Extract<Node, { t: 'rows' }>): string {
  if (/^cases|^dcases/.test(n.env)) {
    return n.rows
      .map((r, i) => {
        const cond = r.slice(1).map(speakList).join(' ').replace(/^(if|when|for|otherwise)\b/, (w) => w).trim();
        const joined = cond ? (/^(if|when|for|otherwise|where)\b/.test(cond) ? `, ${cond}` : `, when ${cond}`) : '';
        return `${i === 0 ? 'either ' : 'or '}${speakList(r[0] ?? [])}${joined}`;
      })
      .join('; ');
  }
  if (/matrix|array/.test(n.env) && n.rows.some((r) => r.length > 1) && n.env !== 'array') {
    return `a ${n.rows.length} by ${Math.max(...n.rows.map((r) => r.length))} matrix with rows ${n.rows.map((r) => r.map(speakList).join(', ')).join('; ')}`;
  }
  return n.rows
    .map((r) => speakList(r.flat()))
    .filter(Boolean)
    .map((s, i) => (i > 0 && /^(equals|is )/.test(s) ? `which ${s}` : s))
    .join('; ');
}

function speakList(items: Node[]): string {
  const out: string[] = [];
  let prev: Kind = 'start';
  const push = (s: string, k: Kind) => {
    if (s) out.push(s);
    prev = k;
  };
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    const next = items[i + 1];
    // "x_1, …, x_n" → "x sub 1 through x sub n"
    if (val(n) === ',' && isDots(next) && val(items[i + 2]) === ',') {
      push('through', 'bin');
      i += 2;
      continue;
    }
    switch (n.t) {
      case 'break':
        push(',', 'punct');
        break;
      case 'num':
        push(n.v, 'atom');
        break;
      case 'text':
        push(speakWord(n.v), 'atom');
        break;
      case 'group':
        push(speakList(n.items), 'atom');
        break;
      case 'accent': {
        const a = speakList(n.a);
        push(`${a} ${ACCENTS[n.v]}`.trim(), 'atom');
        break;
      }
      case 'sqrt': {
        const root = n.n ? (speakList(n.n) === '3' ? 'the cube root of' : `the ${speakList(n.n)}th root of`) : 'the square root of';
        push(`${root} ${speakList(n.a)}${isSimple(n.a) ? '' : ','}`, 'atom');
        break;
      }
      case 'frac': {
        if (n.binom) {
          push(`${speakList(n.a)} choose ${speakList(n.b)}`, 'atom');
          break;
        }
        const top = val(n.a[0]) === 'partial' || val(n.a[0]) === '∂' ? n.a : null;
        const bottom = val(n.b[0]) === 'partial' || val(n.b[0]) === '∂' ? n.b : null;
        if (top && bottom) {
          push(`the partial derivative of ${speakList(top.slice(1))} with respect to ${speakList(bottom.slice(1))}`.replace('derivative of  with', 'derivative with'), 'atom');
        } else if (isSimple(n.a) && isSimple(n.b)) {
          const f = `${speakList(n.a)} over ${speakList(n.b)}`;
          push(f === '1 over 2' ? 'one half' : f, 'atom');
        } else if (isSimple(n.b)) push(`${speakList(n.a)}, all over ${speakList(n.b)},`, 'atom');
        else push(`${speakList(n.a)}, divided by ${speakList(n.b)},`, 'atom');
        break;
      }
      case 'script':
        push(speakScript(n), 'atom');
        break;
      case 'rows':
        push(speakRows(n), 'atom');
        break;
      case 'fence': {
        const before = items[i - 1];
        if (looksLikeCall(before, n)) {
          const inner = speakList(n.items);
          const said = out[out.length - 1] ?? '';
          push(`${/ of$/.test(said) || !inner ? '' : 'of '}${inner}${n.items.length > 1 || (next && val(next) !== ',') ? ',' : ''}`, 'atom');
        } else push(speakFence(n, prev, next), 'atom');
        break;
      }
      default: {
        const v = n.v;
        if (isDots(n)) push('and so on', 'atom');
        else if (v === '-' || v === '−') push(prev === 'atom' ? 'minus' : 'negative', prev === 'atom' ? 'bin' : 'bin');
        else if (v === ':' && next && val(next) === '=') {
          push('is defined as', 'rel');
          i++;
        } else if (v === '|') push('given', 'rel');
        else if (v === '‖') push('relative to', 'rel');
        else if (BIG[v]) push(`${BIG[v]} of`, 'bin');
        else if (OPERATORS[v]) push(`${OPERATORS[v]} of`, 'bin');
        else if (FUNCTIONS[v]) push(next?.t === 'fence' ? FUNCTIONS[v] : /^the /.test(FUNCTIONS[v]) ? `${FUNCTIONS[v]} of` : FUNCTIONS[v], 'atom');
        else if (v === 'nabla' || v === '∇') push('the gradient of', 'bin');
        else if (v === 'partial' || v === '∂') push('partial', 'bin');
        else if (BB[v]) push(BB[v] + (/^bb[EPV]$/.test(v) && next?.t !== 'fence' ? ' of' : ''), 'atom');
        else if (/^bb/.test(v)) push(v.slice(2), 'atom');
        else if (RELATIONS[v]) push(RELATIONS[v], 'rel');
        else if ((v === '×' || v === 'times') && items[i - 1]?.t === 'num' && next?.t === 'num' && !/^10$/.test(next.v)) push('by', 'bin');
        else if (BINARY[v]) push(prev === 'start' || prev === 'rel' ? (v === '+' ? 'plus' : '') : BINARY[v], 'bin');
        else if (WORDS[v]) push(WORDS[v], 'atom');
        else if (GREEK[v]) push(GREEK[v], 'atom');
        else if (GREEK_CMDS.has(v)) push(v.replace(/^var/, ''), 'atom');
        else if (v === ',' || v === ';') push(',', 'punct');
        else if (v === '.' || v === ':' || v === '!' || v === '?') push(v === '!' ? 'factorial' : v === ':' ? ',' : v, 'punct');
        else if (n.t === 'sym' && /[\p{L}\p{N}]/u.test(v)) {
          // Adjacent letters that TeX would set as a word: pos, lrate
          let j = i;
          let word = v;
          while (items[j + 1]?.t === 'sym' && /^[a-zA-Z]$/.test((items[j + 1] as { v: string }).v) && /[a-z]/i.test(v)) word += (items[++j] as { v: string }).v;
          if (word.length >= 3 && /[aeiou]/i.test(word) && /^[A-Za-z]?[a-z]+$/.test(word)) {
            push(word, 'atom');
            i = j;
          } else push(v, 'atom');
        }
      }
    }
  }
  return out
    .join(' ')
    .replace(/\bnegative the\b/g, 'minus the')
    .replace(/\s+([,;.])/g, '$1')
    .replace(/,(\s*,)+/g, ',')
    .replace(/,\s*([.;])/g, '$1')
    .replace(/^[,;.\s]+/, '')
    .replace(/,\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDots(n: Node | undefined): boolean {
  return /^(ldots|cdots|dots|dotsc|dotsb|dotsm|vdots|ddots|…|⋯)$/.test(val(n));
}

/** Speaks a TeX expression. Returns an empty string when there is nothing to say. */
export function texToSpeech(tex: string): string {
  // Two or three single dots written by hand mean an ellipsis
  const src = String(tex || '').replace(/(\.\s*){3}/g, '\\ldots ');
  return speakList(new Parser(tokenize(src)).list(() => false));
}
