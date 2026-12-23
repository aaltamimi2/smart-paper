/** Word's own equation format (OMML) as TeX, so equations are drawn and spoken like any other paper's. */

const kids = (n: Node): Element[] => Array.from(n.childNodes).filter((k) => k.nodeType === 1) as Element[];
const name = (n: Node) => (n as Element).nodeName.replace(/^.*:/, '');
const child = (n: Node | undefined, tag: string) => (n ? kids(n).find((k) => name(k) === tag) : undefined);

/** `<m:chr m:val="∑"/>`: null when the setting is absent */
function setting(properties: Element | undefined, tag: string): string | null {
  const el = child(properties, tag);
  return el ? (el.getAttribute('m:val') ?? '') : null;
}
const isOn = (value: string | null) => value !== null && !/^(?:0|false|off)$/.test(value);

const GREEK: Record<string, string> = Object.fromEntries(
  ('α alpha β beta γ gamma δ delta ε varepsilon ϵ epsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu µ mu ν nu ξ xi π pi ϖ varpi ρ rho ϱ varrho σ sigma ς varsigma ' +
    'τ tau υ upsilon φ varphi ϕ phi χ chi ψ psi ω omega Γ Gamma Δ Delta ∆ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega')
    .split(' ').reduce<[string, string][]>((all, s, i, list) => (i % 2 ? [...all, [list[i - 1], `\\${s}`]] : all), []),
);
const SYMBOLS: Record<string, string> = {
  ...GREEK,
  '×': '\\times', '·': '\\cdot', '⋅': '\\cdot', '∙': '\\cdot', '∗': '*', '÷': '\\div', '±': '\\pm', '∓': '\\mp', '−': '-', '–': '-', '∘': '\\circ', '°': '^{\\circ}',
  '≤': '\\leq', '≥': '\\geq', '≠': '\\neq', '≈': '\\approx', '≡': '\\equiv', '∼': '\\sim', '≃': '\\simeq', '≅': '\\cong', '∝': '\\propto', '≪': '\\ll', '≫': '\\gg', '≲': '\\lesssim', '≳': '\\gtrsim',
  '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow', '↦': '\\mapsto', '⇌': '\\rightleftharpoons', '↑': '\\uparrow', '↓': '\\downarrow',
  '∞': '\\infty', '∂': '\\partial', '∇': '\\nabla', '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '√': '\\surd',
  '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset', '⊆': '\\subseteq', '⊃': '\\supset', '⊇': '\\supseteq', '∪': '\\cup', '∩': '\\cap', '⋃': '\\bigcup', '⋂': '\\bigcap', '∅': '\\emptyset', '∖': '\\setminus',
  '∀': '\\forall', '∃': '\\exists', '¬': '\\neg', '∧': '\\wedge', '∨': '\\vee', '⊕': '\\oplus', '⊗': '\\otimes', '⊙': '\\odot', '⊥': '\\perp', '∥': '\\parallel', '∣': '\\mid', '‖': '\\|',
  '…': '\\ldots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots', '′': "'", '″': "''", 'ℏ': '\\hbar', 'ℓ': '\\ell', '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil',
  '†': '\\dagger', '‡': '\\ddagger', '⋆': '\\star', '∎': '',
  '\\': '\\backslash', '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', $: '\\text{\\textdollar}', _: '\\_', '&': '\\&', '^': '\\hat{}', '~': '\\sim',
  '\u00a0': '\\ ', '\u2001': '\\quad', '\u2003': '\\quad', '\u2000': '\\ ', '\u2002': '\\ ', '\u2009': '\\,', '\u200a': '\\,', '\u2005': '\\ ', '\u205f': '\\ ', '\u2061': '', '\u2062': '', '\u2063': '', '\u200b': '',
};
const DOUBLE_STRUCK: Record<string, string> = { ℝ: 'R', ℂ: 'C', ℕ: 'N', ℤ: 'Z', ℚ: 'Q', ℙ: 'P', '𝔼': 'E', '𝔽': 'F', '𝕀': 'I', '𝟙': '1' };
const FUNCTIONS = /^(?:arccos|arcsin|arctan|arg|cosh?|coth?|csc|deg|det|dim|exp|gcd|inf|ker|lg|lim|liminf|limsup|ln|log|max|min|Pr|sec|sinh?|sup|tanh?)$/;
const NARY: Record<string, string> = { '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge', '⨁': '\\bigoplus', '⨂': '\\bigotimes' };
const ACCENTS: Record<string, string> = {
  '\u0302': 'hat', '^': 'hat', 'ˆ': 'hat', '\u0303': 'tilde', '~': 'tilde', '˜': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '¯': 'bar', '‾': 'bar', '\u0307': 'dot', '˙': 'dot', '\u0308': 'ddot', '¨': 'ddot',
  '\u20db': 'dddot', '\u20d7': 'vec', '→': 'vec', '\u20d6': 'overleftarrow', '\u20e1': 'overleftrightarrow', '\u0306': 'breve', '\u030c': 'check', '\u0301': 'acute', '\u0300': 'grave', '\u030a': 'mathring', '\u0332': 'underline',
};
const LARGE = /^[()[\]|./]$|^\\(?:[{}|]|langle|rangle|[lr]floor|[lr]ceil)$/;

/** Characters as TeX, with a space after each command so that it doesn't run into the next letter */
function characters(text: string): string {
  let out = '';
  for (const ch of text) {
    if (DOUBLE_STRUCK[ch]) {
      out += `\\mathbb{${DOUBLE_STRUCK[ch]}}`;
      continue;
    }
    // Mathematical italic and bold letters are ordinary letters to TeX
    const tex = SYMBOLS[ch] ?? [...ch.normalize('NFKC')].map((c) => SYMBOLS[c] ?? c).join('');
    out += /\\[a-zA-Z]+$/.test(tex) ? `${tex} ` : tex;
  }
  return out;
}

const plainText = (text: string) => `\\text{${text.replace(/[\\{}^~$]/g, '').replace(/[%#&_]/g, '\\$&')}}`;

function run(n: Element): string {
  const properties = child(n, 'rPr');
  let text = '';
  for (const k of kids(n)) {
    if (name(k) === 't') text += k.textContent ?? '';
    else if (name(k) === 'br') text += '\n';
    else if (name(k) === 'tab') text += ' ';
  }
  if (!text) return '';
  if (isOn(setting(properties, 'nor'))) return plainText(text.replace(/\n/g, ' '));
  const style = setting(properties, 'sty');
  if (FUNCTIONS.test(text.trim())) return `\\${text.trim()} `;
  if (style === 'p' && /^\s*[A-Za-z]{2,}\s*$/.test(text)) return `\\operatorname{${text.trim()}}`;
  // Words typed into an equation box: a run of letters with spaces between them
  if (/^[A-Za-z][A-Za-z,. ]*$/.test(text) && /[a-z]{2,} [a-z]{2,}|^\s*[a-z]+\s+$/i.test(text) && text.trim().length > 2) return plainText(text);
  const tex = characters(text.replace(/\n/g, ' '));
  if (style === 'b' || style === 'bi') return `\\mathbf{${tex.trim()}}`;
  const script = setting(properties, 'scr');
  const face = script && ({ 'double-struck': 'mathbb', script: 'mathcal', fraktur: 'mathfrak' } as Record<string, string>)[script];
  return face ? `\\${face}{${tex.trim()}}` : tex;
}

const inner = (n: Element | undefined): string => (n ? kids(n).map(convert).join('') : '');
const part = (n: Element, tag: string) => inner(child(n, tag)).trim();
/** One letter or command can carry a script as it is; anything longer needs braces */
const base = (tex: string) => (/^(?:[A-Za-z0-9]|\\[a-zA-Z]+|\\(?:mathbf|mathbb|mathcal|operatorname|text|hat|bar|tilde|vec|dot)\{[^{}]*\})$/.test(tex) ? tex : `{${tex}}`);

function delimiter(raw: string | null, standard: string): string {
  const ch = raw ?? standard;
  if (!ch) return '.';
  const tex = characters(ch).trim();
  return LARGE.test(tex) ? tex : '.';
}

function rows(n: Element): string[] {
  return kids(n).filter((k) => name(k) === 'e').map((k) => inner(k).trim());
}

function convert(n: Element): string {
  const tag = name(n);
  const properties = child(n, `${tag}Pr`);
  switch (tag) {
    case 'r':
      return run(n);
    case 'f': {
      const [top, bottom] = [part(n, 'num'), part(n, 'den')];
      const type = setting(properties, 'type');
      if (type === 'noBar') return `\\binom{${top}}{${bottom}}`;
      return type === 'lin' ? `${base(top)}/${base(bottom)}` : `\\frac{${top}}{${bottom}}`;
    }
    case 'sSup':
      return `${base(part(n, 'e'))}^{${part(n, 'sup')}}`;
    case 'sSub':
      return `${base(part(n, 'e'))}_{${part(n, 'sub')}}`;
    case 'sSubSup':
      return `${base(part(n, 'e'))}_{${part(n, 'sub')}}^{${part(n, 'sup')}}`;
    case 'sPre':
      return `{}_{${part(n, 'sub')}}^{${part(n, 'sup')}}${base(part(n, 'e'))}`;
    case 'rad': {
      const degree = part(n, 'deg');
      return degree ? `\\sqrt[${degree}]{${part(n, 'e')}}` : `\\sqrt{${part(n, 'e')}}`;
    }
    case 'd': {
      const separator = characters(setting(properties, 'sepChr') ?? '|').trim();
      const parts = rows(n);
      const body = parts.join(parts.length > 1 ? ` ${separator} ` : '');
      const [open, close] = [delimiter(setting(properties, 'begChr'), '('), delimiter(setting(properties, 'endChr'), ')')];
      if (open === '.' && close === '.') return body;
      // Definitions by cases have a brace on the left only
      if (open === '\\{' && close === '.') return `\\begin{cases}${body.replace(/^\\begin\{(aligned|matrix)\}([\s\S]*)\\end\{\1\}$/, '$2')}\\end{cases}`;
      if (parts.length === 1 && /^\\begin\{matrix\}[\s\S]*\\end\{matrix\}$/.test(body)) {
        const kind = ({ '()': 'pmatrix', '[]': 'bmatrix', '||': 'vmatrix' } as Record<string, string>)[open + close];
        if (kind) return body.replace(/\{matrix\}/g, `{${kind}}`);
      }
      return /\\(?:frac|sum|prod|int|begin|binom|sqrt)/.test(body) || /\./.test(open + close) ? `\\left${open} ${body}\\right${close}` : `${open}${/^\\[a-z]/.test(open) ? ' ' : ''}${body}${close}`;
    }
    case 'nary': {
      const ch = setting(properties, 'chr') ?? '∫';
      const sign = NARY[ch] ?? characters(ch).trim();
      const sub = part(n, 'sub');
      const sup = part(n, 'sup');
      return `${sign}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${part(n, 'e')}`;
    }
    case 'func': {
      const f = part(n, 'fName');
      const plain = f.match(/^([A-Za-z]{2,})$/);
      return `${plain ? `\\operatorname{${f}}` : f} ${part(n, 'e')}`;
    }
    case 'limLow': {
      const e = part(n, 'e');
      return /^\\[a-zA-Z]+$/.test(e) ? `${e}_{${part(n, 'lim')}}` : `\\underset{${part(n, 'lim')}}{${e}}`;
    }
    case 'limUpp':
      return `\\overset{${part(n, 'lim')}}{${part(n, 'e')}}`;
    case 'acc': {
      const accent = ACCENTS[setting(properties, 'chr') ?? '\u0302'];
      return accent ? `\\${accent}{${part(n, 'e')}}` : part(n, 'e');
    }
    case 'bar':
      return `\\${setting(properties, 'pos') === 'top' ? 'overline' : 'underline'}{${part(n, 'e')}}`;
    case 'groupChr': {
      const ch = setting(properties, 'chr') ?? '⏟';
      const above = setting(properties, 'pos') === 'top';
      if (ch === '⏞' || ch === '⏟') return `\\${above ? 'overbrace' : 'underbrace'}{${part(n, 'e')}}`;
      const arrow = characters(ch).trim();
      return `\\${above ? 'overset' : 'underset'}{${arrow}}{${part(n, 'e')}}`;
    }
    case 'm':
      return `\\begin{matrix}${kids(n).filter((k) => name(k) === 'mr').map((r) => rows(r).join(' & ')).join(' \\\\ ')}\\end{matrix}`;
    case 'eqArr':
      // Word marks the places to line up with a plain "&", which `characters` escapes
      return `\\begin{aligned}${rows(n).map((r) => r.replace(/\\&/g, '&')).join(' \\\\ ')}\\end{aligned}`;
    case 'borderBox':
      return `\\boxed{${part(n, 'e')}}`;
    case 'box':
    case 'phant':
      return part(n, 'e');
    case 'del':
    case 'moveFrom':
      return '';
    default:
      return /Pr$/.test(tag) ? '' : inner(n);
  }
}

/** One `<m:oMath>`: its TeX, and the equation number when it was typed as "#(3)" */
export function ommlToTex(math: Node): { tex: string; number?: string } {
  let tex = inner(math as Element).replace(/\s+/g, ' ').trim();
  let number: string | undefined;
  const typed = tex.match(/\\#\s*(?:\\left)?\(?\s*(?:\\text\{)?\(?([\w.]+)\)?\}?\s*(?:\\right)?\)?\s*(\\end\{aligned\})?$/);
  if (typed) {
    number = typed[1];
    tex = `${tex.slice(0, typed.index)}${typed[2] ?? ''}`.trim();
  }
  // An equation array with one row is only there to hold the number
  if (!/\\\\/.test(tex)) tex = tex.replace(/^\\begin\{aligned\}([\s\S]*)\\end\{aligned\}$/, '$1').replace(/(?<!\\)&/g, '').trim();
  return { tex, ...(number ? { number } : {}) };
}
