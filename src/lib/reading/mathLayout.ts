/**
 * Turns positioned glyphs into TeX using the geometry a typesetter leaves behind: fraction bars,
 * root bars, raised and lowered sizes, and limits over and under large operators.
 *
 * It returns null when any glyph can't be placed with confidence. A picture of the right equation
 * is better than text of a wrong one.
 */

export interface Glyph {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: string;
}

/** A horizontal line: a fraction bar, or the top of a root */
export interface Bar {
  x0: number;
  x1: number;
  y: number;
}

import { TALL_SIGN_FONT } from './drawnSigns.ts';

export const MATH_FONT = /CMMI|CMSY|CMEX|MSBM|MSAM|EUFM|EUSM|EURM|CMBSY|RSFS|Math(?!ew)|Symbol|MTMI|MTSY|MTEX|txsy|txmi|pxmi|pxsy|NewTXMI|stmary|wasy|TeX_AMS|BBOLD|DSROM|ESINT/i;
// Not Latin Modern's italics, which theorems are set in
export const ROMAN_MATH_FONT = /^(?!.*Ital)(CMR|LMRoman|SFRM|CMBX|LMMathRoman)\d/i;
export const BIG_FONT = /CMEX|MTEX|LMMathExt|MathExtension|ESINT/i;
const SYMBOL_FONT = /CMSY|CMBSY|MTSY|txsy|pxsy|LMMathSymbols/i;
const ITALIC_FONT = /CMMI|MTMI|txmi|pxmi|NewTXMI|LMMathItalic/i;

/** TeX's maths italic font puts Greek letters below code 32; some PDFs leave them unmapped. */
const ITALIC_LOW = ['\\Gamma', '\\Delta', '\\Theta', '\\Lambda', '\\Xi', '\\Pi', '\\Sigma', '\\Upsilon', '\\Phi', '\\Psi', '\\Omega', '\\alpha', '\\beta', '\\gamma', '\\delta', '\\epsilon', '\\zeta', '\\eta', '\\theta', '\\iota', '\\kappa', '\\lambda', '\\mu', '\\nu', '\\xi', '\\pi', '\\rho', '\\sigma', '\\tau', '\\upsilon', '\\phi', '\\chi', '\\psi', '\\omega', '\\varepsilon', '\\vartheta', '\\varpi', '\\varrho', '\\varsigma', '\\varphi'];

/** The first codes of TeX's extension font: brackets in growing sizes. */
const BIG_LOW = [...'()[]⌊⌋⌈⌉{}⟨⟩|‖/\\()()[]⌊⌋⌈⌉{}⟨⟩/\\'];

export const TEX: Record<string, string> = {
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ϵ: '\\epsilon', ε: '\\varepsilon', ζ: '\\zeta', η: '\\eta', θ: '\\theta', ϑ: '\\vartheta', ι: '\\iota', κ: '\\kappa', λ: '\\lambda', μ: '\\mu', µ: '\\mu', ν: '\\nu', ξ: '\\xi', π: '\\pi', ϖ: '\\varpi', ρ: '\\rho', ϱ: '\\varrho', σ: '\\sigma', ς: '\\varsigma', τ: '\\tau', υ: '\\upsilon', φ: '\\varphi', ϕ: '\\phi', χ: '\\chi', ψ: '\\psi', ω: '\\omega',
  Γ: '\\Gamma', Δ: '\\Delta', '∆': '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Ξ: '\\Xi', Π: '\\Pi', Σ: '\\Sigma', Υ: '\\Upsilon', Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
  '−': '-', '–': '-', '∗': '*', '∥': '\\|', '‖': '\\|', '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∮': '\\oint', '∬': '\\iint', '∭': '\\iiint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⨁': '\\bigoplus', '⨂': '\\bigotimes',
  '∼': '\\sim', '≁': '\\nsim', '≲': '\\lesssim', '≳': '\\gtrsim', '~': '\\sim', '⊤': '\\top', '⊥': '\\perp', '≤': '\\leq', '≥': '\\geq', '⩽': '\\leq', '⩾': '\\geq', '≈': '\\approx', '≠': '\\neq', '≡': '\\equiv', '≃': '\\simeq', '≅': '\\cong', '∝': '\\propto', '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset', '⊆': '\\subseteq', '⊃': '\\supset', '⊇': '\\supseteq', '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset', '∖': '\\setminus',
  '∂': '\\partial', '∇': '\\nabla', '∞': '\\infty', '±': '\\pm', '∓': '\\mp', '×': '\\times', '÷': '\\div', '·': '\\cdot', '⋅': '\\cdot', '∙': '\\cdot', '∘': '\\circ', '○': '\\circ', '•': '\\bullet', '●': '\\bullet', '⊖': '\\ominus', '≔': ':=', '∕': '/', '‑': '-', '⇌': '\\rightleftharpoons', '◦': '\\circ', '⊙': '\\odot', '⊗': '\\otimes', '⊕': '\\oplus', '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '↦': '\\mapsto', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow', '↑': '\\uparrow', '↓': '\\downarrow',
  '∀': '\\forall', '∃': '\\exists', '¬': '\\neg', '∧': '\\wedge', '∨': '\\vee', '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', 'ℓ': '\\ell', 'ℏ': '\\hbar', 'ℜ': '\\Re', 'ℑ': '\\Im', '†': '\\dagger', '‡': '\\ddagger', '′': "'", '″': "''", '…': '\\dots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots', '≪': '\\ll', '≫': '\\gg', '≺': '\\prec', '≻': '\\succ', '⪯': '\\preceq', '⪰': '\\succeq', '⋠': '\\npreceq', '∣': '|', '≜': '\\triangleq', '△': '\\triangle', '★': '\\star', '⋆': '\\star', '⊢': '\\vdash', '⊨': '\\models', '°': '^{\\circ}',
  '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '&': '\\&', _: '\\_', $: '\\$', '“': '``', '”': "''", '’': "'",
};
const DIRECT = /^[a-zA-Z0-9=<>+\-*/()[\],.;:!?|'"`]$/;
export const ACCENT: Record<string, string> = { '˜': 'tilde', '̃': 'tilde', '~': 'tilde', 'ˆ': 'hat', '̂': 'hat', '^': 'hat', '¯': 'bar', '̄': 'bar', 'ˉ': 'bar', '‾': 'bar', '⃗': 'vec', '˙': 'dot', '̇': 'dot', '¨': 'ddot', '̈': 'ddot', 'ˇ': 'check', '̌': 'check', '˘': 'breve' };
const ITALIC_NAME = /-It$|\.I(?:\+\d+)?$/;
const UPRIGHT_FONT = /(?:Regular|Roman|SR|Regu)$/;
const FUNCTIONS = /^(?:log|ln|exp|sin|cos|tan|tanh|sinh|cosh|max|min|sup|inf|lim|det|dim|ker|arg|deg|gcd|Pr|cot|sec|csc|arcsin|arccos|arctan)$/;
const LARGE = /^\\(?:sum|prod|coprod|i{1,3}nt|oint|bigcup|bigcap|bigoplus|bigotimes)$/;

/** A placed piece of the formula */
interface Atom {
  tex: string;
  x0: number;
  x1: number;
  /** Baseline */
  y: number;
  top: number;
  bottom: number;
  size: number;
  kind: 'glyph' | 'word' | 'large' | 'big' | 'accent' | 'root' | 'box';
}

class Unreadable extends Error {}

export const ACCENT_CHAR = new RegExp(`^[${Object.keys(ACCENT).filter((c) => c !== '~' && c !== '^').join('')}]$`, 'u');

/** Decodes characters that TeX's symbol fonts store under ordinary letters. */
export function decodeBig(g: { str: string; font: string }): string {
  if (!BIG_FONT.test(g.font)) return g.str;
  return g.str.replace(/[\u0000-\u001f]/g, (c) => BIG_LOW[c.charCodeAt(0)]).replace(/["h]/g, '[').replace(/[#i]/g, ']').replace(/[PX]/g, '∑').replace(/[QY]/g, '∏').replace(/[RZ]/g, '∫').replace(/[SU]/g, '⋃').replace(/[TV]/g, '⋂').replace(/[bcd]/g, 'ˆ').replace(/[efg]/g, '˜').replace(/[LM]/g, '⨁').replace(/[NO]/g, '⨂');
}

function toAtoms(g: Glyph): Atom[] {
  const raw = decodeBig(g);
  if (!raw.trim()) return [];
  const big = BIG_FONT.test(g.font);
  if (big && g.str.includes('z')) throw new Unreadable('brace under a formula');
  const chars = [...raw.normalize('NFC')];
  const step = g.width / Math.max(1, chars.length);
  const make = (tex: string, i: number, n: number, kind: Atom['kind']): Atom => {
    // Glyphs of TeX's extension font hang below their reference point
    const tall = kind === 'large' ? (/[XYZ]/.test(g.str) ? 1.4 : 1) : 1.2;
    return big
      ? { tex, x0: g.x + step * i, x1: g.x + step * (i + n), y: g.y - (g.size * tall) / 2 - g.size * 0.25, top: g.y, bottom: g.y - g.size * tall, size: kind === 'large' && g.font === TALL_SIGN_FONT ? g.size / (/∫/.test(g.str) ? 2.2 : 1.4) : g.size, kind: kind === 'glyph' ? 'big' : kind }
      : { tex, x0: g.x + step * i, x1: g.x + step * (i + n), y: g.y, top: g.y + g.size * 0.72, bottom: g.y - g.size * 0.21, size: g.size, kind };
  };
  const out: Atom[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (/\s/.test(ch) && !ITALIC_FONT.test(g.font)) continue;
    if (ch === ' ' || ch === '\u00a0') continue;
    const code = ch.codePointAt(0) as number;
    if (code < 32) {
      if (!ITALIC_FONT.test(g.font) || /^R?MTMI/.test(g.font)) throw new Unreadable('unmapped glyph');
      out.push(make(bold(ITALIC_LOW[code], g.font), i, 1, 'glyph'));
      continue;
    }
    if (ch === '√') {
      out.push({ ...make('', i, 1, 'root'), top: g.y + 1, bottom: g.y - g.size });
      continue;
    }
    if (/[\u0300-\u036f]/.test(ch) && ACCENT[ch] && /[\p{L}\p{M}]/u.test(chars[i - 1] ?? '') && out.length) {
      // An accent stored behind its letter
      const letter = out[out.length - 1];
      out[out.length - 1] = { ...letter, tex: `\\${ACCENT[ch]}{${letter.kind === 'word' ? `\\text{${letter.tex}}` : letter.tex}}`, kind: letter.kind === 'word' ? 'glyph' : letter.kind };
      continue;
    }
    if (big && ACCENT_CHAR.test(ch)) {
      // A wide hat is placed from the same baseline as an ordinary one
      out.push({ ...make(ACCENT[ch], i, 1, 'accent'), y: g.y });
      continue;
    }
    if (ACCENT_CHAR.test(ch) || ((ch === '~' || ch === '^') && ROMAN_MATH_FONT.test(g.font))) {
      out.push(make(ACCENT[ch], i, 1, 'accent'));
      continue;
    }
    if (/\p{L}/u.test(ch) && ch.length === 1 && code < 0x250 && !ITALIC_FONT.test(g.font) && !SYMBOL_FONT.test(g.font) && !/MSBM|BBOLD|DSROM|RSFS|EUFM|EUSM/i.test(g.font) && !/Ital/i.test(g.font) && !(ITALIC_NAME.test(g.font) && raw.trim().length < 3)) {
      // Upright letters: a whole word, such as "softmax"
      let j = i + 1;
      while (j < chars.length && /[\p{L}\-]/u.test(chars[j]) && !(chars[j] === '-' && !/\p{L}/u.test(chars[j + 1] ?? ''))) j++;
      const word = chars.slice(i, j).join('');
      // Author manuscripts have one font for words and variables: "ka" is k times a, and "iα" are two indices
      if (g.font === 'STIXMath' && (/[α-ωϕϵ]/.test(word) || (word.length === 2 && !/^(?:p[HK]|or|is|if|of|at|to|in|by|as|on|Re|Im|eq|ex|ln|nm|cm|ms|kg|Hz|[mn]M|eV|mV|kJ|kT)$/.test(word)))) {
        for (let k = i; k < j; k++) out.push(make(TEX[chars[k]] ?? chars[k], k, 1, 'glyph'));
        i = j - 1;
        continue;
      }
      // A label such as the "b" of "bulk", in a font that says it is upright
      out.push(make(word.length === 1 && /[a-z]/.test(word) && UPRIGHT_FONT.test(g.font) ? `\\mathrm{${word}}` : word.length === 1 ? bold(word, g.font, true) : word, i, j - i, word.length === 1 ? 'glyph' : 'word'));
      i = j - 1;
      continue;
    }
    const plain = ch.normalize('NFKC');
    let tex = TEX[ch] ?? TEX[plain] ?? (DIRECT.test(plain) ? plain : null);
    if (tex === null) {
      if (/^\p{L}$/u.test(plain)) tex = plain;
      else throw new Unreadable(`unknown glyph ${ch}`);
    }
    if (/^[A-Z]$/.test(plain)) {
      if (/MSBM|BBOLD|DSROM/i.test(g.font) || /[ℝℂℕℤℚℙ𝔼𝔸-𝕐]/u.test(ch)) tex = `\\mathbb{${plain}}`;
      else if (SYMBOL_FONT.test(g.font) || /RSFS|EUSM/i.test(g.font) || /[ℒℋℐℛℬℰℱℳ𝒜-𝒵𝓐-𝓩]/u.test(ch)) tex = `\\mathcal{${plain}}`;
      else if (/EUFM/i.test(g.font)) tex = `\\mathfrak{${plain}}`;
      else tex = bold(tex, g.font);
    } else tex = bold(tex, g.font);
    out.push(make(tex, i, 1, LARGE.test(tex) ? 'large' : big ? 'big' : 'glyph'));
  }
  return out;
}

function bold(tex: string, font: string, upright = false): string {
  if (/^(?:[a-zA-Z]|\\[a-zA-Z]+)$/.test(tex) && /CMMIB|CMBX|CMBSY|SFBX|Bold|Medi\b|-Medi/i.test(font)) return /^\\/.test(tex) ? `\\boldsymbol{${tex}}` : `\\mathbf{${tex}}`;
  return upright && !ROMAN_MATH_FONT.test(font) ? tex : upright ? `\\mathrm{${tex}}` : tex;
}

const box = (atoms: Atom[], tex: string, y: number, size: number): Atom => ({
  tex,
  x0: Math.min(...atoms.map((a) => a.x0)),
  x1: Math.max(...atoms.map((a) => a.x1)),
  y,
  top: Math.max(...atoms.map((a) => a.top)),
  bottom: Math.min(...atoms.map((a) => a.bottom)),
  size,
  kind: 'box',
});

/** Anything in braces, up to five deep */
const GROUP = '\\{(?:[^{}]|\\{(?:[^{}]|\\{(?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*\\})*\\})*\\}';
const SPLIT_POWER = new RegExp(`\\^(${GROUP})('+)\\^(${GROUP})`);
const SPLIT_INDEX = new RegExp(`_(${GROUP})('+)_(${GROUP})`);

/** A prime stands as high as a power, so it can split one: "^{aj}'^{+bk}" is "^{aj'+bk}" */
function joinAtPrimes(tex: string): string {
  let out = tex;
  for (let was = ''; was !== out; ) {
    was = out;
    out = out.replace(SPLIT_POWER, (_, a, primes, b) => `^${a.slice(0, -1)}${primes}${b.slice(1)}`).replace(SPLIT_INDEX, (_, a, primes, b) => `_${a.slice(0, -1)}${b.slice(1)}${primes}`);
  }
  return out;
}

/** A word whose letters were placed one by one */
function joinLetters(tex: string): string {
  // Micrometers, not μ times m
  const units = tex
    .replace(/(\d)-\\mu (?=m(?![a-zA-Z_=]))/g, '$1\\text{-}\\mu ')
    .replace(/(^|\d|\\text\{-\})\\mu ([mMNLsg])(?![a-zA-Z_=])((?:\^\{-?\d\})?)(\/?)((?:[shm](?![a-zA-Z_]))?)/g, (_, before, unit, power, per, next) => `${before}\\mu\\mathrm{${unit}}${power}${per}${next && `\\mathrm{${next}}`}`);
  return units.replace(/(?:\\mathrm\{[a-z]\}){2,}(?:\\text\{[a-z]+\})?|\\mathrm\{[a-z]\}\\text\{[a-z]+\}/g, (run) => {
    const word = run.replace(/\\(?:mathrm|text)\{([a-z]+)\}/g, '$1');
    if (FUNCTIONS.test(word)) return `\\${word} `;
    return word.length > 2 ? `\\text{${word}}` : run;
  });
}

/** Reads a formula. `base` gives the text size and baseline when the formula sits in a sentence. */
export function layoutTex(glyphs: Glyph[], bars: Bar[], base?: { size: number; y: number }): string | null {
  try {
    const whole = joinLetters(joinAtPrimes(read(glyphs.flatMap(toAtoms), bars, base)));
    const tex = base ? whole : withoutNumber(whole);
    // Rows in an index, or an index at a root, belong to a sum inside that was not read as one
    if (/(?<!\\(?:min|max|sup|inf|lim|sum|prod|bigcup|bigcap|bigoplus|int)|\\mathbb\{[EP]\})_\{\\begin|\\sqrt\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}_/.test(tex)) return null;
    // Two indices in a row are pieces of something that was not understood
    if (new RegExp(`_${GROUP}(?:\\^${GROUP})?_|\\^${GROUP}(?:_${GROUP})?\\^`).test(tex)) return null;
    // An index "+" as large as the letters: "v++v-" for v₊ + v₋
    if (/[^{]\+\+|[^{^_][+-]\}\{/.test(tex)) return null;
    // Half of one sum's limits given to the next sum
    if (/_\{=|\\(?:sum|prod)_\{\\(?:leq|geq|in|cap|cup)(?![a-z])|_\{(?:[^{}]|\{[^{}]*\})*(?:=|\\(?:leq|geq|in|cap|cup)) ?\}/.test(tex)) return null;
    // Two equations below each other: the upper limit of the second sum is among the limits of the first
    const limits = tex.match(/_\{\\begin\{aligned\}(.+?)\\end\{aligned\}\}\^(\{(?:[^{}]|\{[^{}]*\})*\})/);
    if (limits && limits[1].split('\\\\').some((row) => row.trim() === limits[2].slice(1, -1))) return null;
    if (!tex || !balanced(tex) || (!base && !pairsUp(tex)) || isDoubtful(tex, base !== undefined)) return null;
    // A star set as a full-size sign is a superscript too
    return joinBold(tex.replace(/([A-Za-z])\*_(\{[^{}]*\})(?!\^)/g, '$1_$2^{*}'));
  } catch (e) {
    if (e instanceof Unreadable) return null;
    throw e;
  }
}

/** Bold words whose letters are stored one by one, without the spaces between them */
const joinBold = (tex: string) =>
  tex.replace(/(?:\\mathbf\{[A-Za-z]\}){8,}/g, (letters) => `\\textbf{${letters.replace(/\\mathbf\{(.)\}/g, '$1').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ')}}`);

/** An equation's number that stands apart, behind it or in a row of its own */
function withoutNumber(tex: string): string {
  const short = tex.replace(/(?:(\\\\ )|\\quad |(?<=[,.]))(?:[([](?:\\text\{Equation ?\})?[A-Z]?\d{1,3}[a-z]?[)\]])(\\end\{aligned\})?$/, '$2');
  return short !== tex && !short.includes('\\\\') ? short.replace(/^\\begin\{aligned\}(.*)\\end\{aligned\}$/, '$1') : short;
}

const FRACTION_INDEX = new RegExp(`\\\\frac${GROUP}${GROUP}_`);
const RELATION = '=|<|>|\\\\(?:approx|equiv|sim|simeq|leq|geq|propto)(?![a-z])';
const NO_BASE = new RegExp(`(?:${RELATION}|\\+|-|\\\\(?:cdot|times|pm)) ?(?:_|\\^\\{(?!\\\\(?:circ|dagger)))`);
/** A row that holds no relation and doesn't go on with the one above: limits or indices set as a row of their own */
const isLoose = (row: string) => row.length < 60 && !new RegExp(`${RELATION}|\\\\(?:to|in|text|frac)(?![a-z])|\\+|-|\\\\(?:times|cdot)`).test(row);

/** Signs that a formula was put together wrongly. A picture of it is right in any case. */
function isDoubtful(tex: string, inText: boolean): boolean {
  if (inText) return false;
  // An index can't belong to a fraction, nor to a sign; the letters of "lim" were read as an equation of their own
  if (FRACTION_INDEX.test(tex) || /_\{\\to ?\}|\(\)|\[\]|\\lfloor\\rfloor|(?:\}|\\quad )!|\\mathrm\{m\}_\{[^{}]*\}\\mathrm\{i\}/.test(tex)) return true;
  if (NO_BASE.test(tex)) return true;
  // The rest of the formula went elsewhere
  if (new RegExp(`(?:${RELATION}|\\+|-|\\\\(?:times|sum|prod|int|pm)|[([])\\s*(?:\\\\end\\{aligned\\})?$`).test(tex)) return true;
  const rows = tex.match(/^\\begin\{aligned\}(.*)\\end\{aligned\}$/)?.[1].split('\\\\') ?? [];
  if (rows.some((row) => isLoose(row.trim()))) return true;
  // A sum whose limits stand as rows, or were lost
  return rows.length > 1 && /\\(?:sum|prod)(?![_^a-z])/.test(tex);
}

function read(input: Atom[], bars: Bar[], base?: { size: number; y: number }): string {
  let atoms = applyAccents(joinTall(input));
  if (!base) {
    // The sentence's full stop or comma after a displayed equation
    const last = [...atoms].sort((a, b) => b.x1 - a.x1)[0];
    if (last && /^[.,;]$/.test(last.tex)) atoms = atoms.filter((a) => a !== last);
  }
  if (!atoms.length) return '';
  // Innermost bars first, so a fraction inside a root is already one piece when the root is read
  // and a fraction as wide as the root over it
  const width = (b: Bar) => b.x1 - b.x0 + (rootOf(atoms, b) ? 3 : 0);
  for (const bar of [...bars].sort((a, b) => width(a) - width(b))) atoms = applyBar(atoms, bar);
  if (atoms.some((a) => a.kind === 'root')) throw new Unreadable('root without a bar');
  return readRows(atoms, base);
}

/** Very tall brackets are drawn as several pieces on top of each other. */
function joinTall(atoms: Atom[]): Atom[] {
  const out: Atom[] = [];
  for (const a of atoms) {
    const same = a.kind === 'big' ? out.find((o) => o.kind === 'big' && o.tex === a.tex && Math.abs(o.x0 - a.x0) < 0.6) : undefined;
    if (same) {
      same.top = Math.max(same.top, a.top);
      same.bottom = Math.min(same.bottom, a.bottom);
    } else out.push({ ...a });
  }
  return out;
}

function applyAccents(atoms: Atom[]): Atom[] {
  const out = [...atoms];
  for (const accent of atoms.filter((a) => a.kind === 'accent')) {
    const mid = (accent.x0 + accent.x1) / 2;
    const under = out
      .filter((a) => a.kind !== 'accent' && a.kind !== 'root' && a.x0 - 1.2 < mid && a.x1 + 1.2 > mid && Math.abs(a.y - accent.y) < accent.size * 0.8)
      // The accent of a slanted letter can stand nearer to its index
      .sort((a, b) => Number(b.size > accent.size * 0.9) - Number(a.size > accent.size * 0.9) || Math.abs((a.x0 + a.x1) / 2 - mid) - Math.abs((b.x0 + b.x1) / 2 - mid))[0];
    if (!under) throw new Unreadable('stray accent');
    const isWord = under.kind === 'word';
    out[out.indexOf(under)] = { ...under, kind: isWord ? 'glyph' : under.kind, tex: `\\${accent.tex}{${isWord ? `\\text{${under.tex}}` : under.tex}}`, top: under.top + accent.size * 0.2 };
    out.splice(out.indexOf(accent), 1);
  }
  return out;
}

const rootOf = (atoms: Atom[], bar: Bar) => atoms.find((a) => a.kind === 'root' && Math.abs(a.x1 - bar.x0) < 2 && Math.abs(a.top - bar.y) < a.size * 0.35);

function applyBar(atoms: Atom[], bar: Bar): Atom[] {
  const root = rootOf(atoms, bar);
  const within = (a: Atom) => a.kind !== 'root' && (a.x0 + a.x1) / 2 > bar.x0 - 0.5 && (a.x0 + a.x1) / 2 < bar.x1 + 0.5;
  if (root) {
    const inside = nearest(atoms.filter((a) => within(a) && a.top < bar.y + 2 && a.bottom > bar.y - a.size * 3.4), bar.y, false);
    if (!inside.length) throw new Unreadable('empty root');
    const size = mainSize(inside);
    const b = box([root, ...inside], `\\sqrt{${readRows(inside)}}`, mainBaseline(inside, size), size);
    return [...atoms.filter((a) => a !== root && !inside.includes(a)), b];
  }
  const above = nearest(atoms.filter((a) => within(a) && (a.top + a.bottom) / 2 > bar.y), bar.y, true);
  const below = nearest(atoms.filter((a) => within(a) && (a.top + a.bottom) / 2 < bar.y), bar.y, false);
  if (!above.length || !below.length) {
    // A fraction whose numbers went to another line leaves a gap in this one
    const row = atoms.filter((a) => bar.y > a.y + a.size * 0.1 && bar.y < a.y + a.size * 0.45);
    if (!above.length && !below.length && row.some((a) => a.x1 < bar.x0 + 1) && row.some((a) => a.x0 > bar.x1 - 1) && !row.some((a) => a.x0 < bar.x1 - 1 && a.x1 > bar.x0 + 1)) throw new Unreadable('fraction without its numbers');
    return atoms; // some other line, such as an underline
  }
  const used = [...above, ...below];
  // A fraction inside a script or a sentence is set smaller than the text it stands in
  const inner = Math.max(mainSize(above), mainSize(below));
  const b = box(used, `\\frac{${readRows(above)}}{${readRows(below)}}`, bar.y - inner * 0.25, inner);
  return [...atoms.filter((a) => !used.includes(a)), { ...b, x0: Math.min(b.x0, bar.x0), x1: Math.max(b.x1, bar.x1) }];
}

/** The row of pieces next to a bar, grown outward while they touch each other. */
function nearest(atoms: Atom[], y: number, up: boolean): Atom[] {
  const sorted = [...atoms].sort((a, b) => (up ? a.bottom - b.bottom : b.top - a.top));
  const got: Atom[] = [];
  let edge = y;
  for (const a of sorted) {
    const gap = up ? a.bottom - edge : edge - a.top;
    if (gap > a.size * (got.length ? 0.12 : 0.75)) break;
    got.push(a);
    edge = up ? Math.max(edge, a.top) : Math.min(edge, a.bottom);
  }
  return got;
}

/** A bracket can be as tall as what it holds, so it says nothing about the size of the letters */
const mainSize = (atoms: Atom[]) => Math.max(...(atoms.some((a) => a.kind !== 'big') ? atoms.filter((a) => a.kind !== 'big') : atoms).map((a) => a.size));

function mainBaseline(atoms: Atom[], size: number): number {
  const main = atoms.filter((a) => a.size > size * 0.9 && a.kind !== 'big' && a.kind !== 'large');
  const from = main.length ? main : atoms;
  const count = new Map<number, number>();
  from.forEach((a) => count.set(Math.round(a.y * 2) / 2, (count.get(Math.round(a.y * 2) / 2) || 0) + (a.kind === 'box' ? 0.4 : /^(?:[=+]|-|\\(?:pm|approx|sim|leq|geq|equiv|to))$/.test(a.tex) ? 4 : 1)));
  const [[usual]] = [...count].sort((a, b) => b[1] - a[1]);
  // Indices as large as the letters can outnumber them, but none comes first
  const first = from.filter((a) => a.kind !== 'box' && a.kind !== 'accent').sort((a, b) => a.x0 - b.x0)[0];
  return first && /^(?:[A-Za-z]|\\[a-zA-Z]+)/.test(first.tex) && first.y - usual > size * 0.15 && first.y - usual < size * 0.45 ? Math.round(first.y * 2) / 2 : usual;
}

function readRows(atoms: Atom[], base?: { size: number; y: number }): string {
  const size = base?.size ?? mainSize(atoms);
  const limits = base ? [] : atoms.filter((a) => a.kind === 'large').flatMap((op) => [...limitsOf(op, atoms, size, true), ...limitsOf(op, atoms, size, false)]);
  const main = atoms.filter((a) => a.size > size * 0.9 && a.kind !== 'big' && a.kind !== 'large' && a.kind !== 'box' && !limits.includes(a));
  const lines: { y: number; atoms: Atom[] }[] = [];
  if (base) lines.push({ y: base.y, atoms: [] });
  else {
    for (const a of [...main].sort((p, q) => q.y - p.y)) if (!lines.some((l) => Math.abs(l.y - a.y) < size * 0.55)) lines.push({ y: a.y, atoms: [] });
    if (!lines.length) lines.push({ y: mainBaseline(atoms, size), atoms: [] });
    // Baselines settle on where most glyphs are
    for (const l of lines) {
      const own = main.filter((a) => Math.abs(a.y - l.y) < size * 0.55);
      if (own.length) l.y = mainBaseline(own, size);
    }
  }
  if (lines.length === 1) return readRow(atoms, lines[0].y, size, base !== undefined);

  // One brace followed by several rows: a definition by cases
  const brace = atoms.find((a) => a.kind === 'big' && a.tex === '\\{');
  if (brace && !atoms.some((a) => a.kind === 'big' && a.tex === '\\}')) {
    const right = atoms.filter((a) => a.x0 >= brace.x1 - 1);
    const left = atoms.filter((a) => a !== brace && a.x1 <= brace.x0 + 1);
    const rows = readRowsApart(right, size);
    if (rows.length < 2 || left.length + right.length + 1 !== atoms.length) throw new Unreadable('brace');
    return `${left.length ? readRows(left) : ''}\\begin{cases}${rows.join('\\\\ ')}\\end{cases}`;
  }
  const rows = readRowsApart(atoms, size);
  return `\\begin{aligned}${rows.join('\\\\ ')}\\end{aligned}`;
}

/** The limits of a sum that are set as large as the letters: a short row in the middle, right over or under it */
function limitsOf(op: Atom, atoms: Atom[], size: number, up: boolean): Atom[] {
  const middle = (op.x0 + op.x1) / 2;
  const next = atoms.filter((a) => a.kind !== 'large' && a.kind !== 'big' && (up ? a.y > op.top - size * 0.35 && a.bottom < op.top + size * 0.6 : a.top < op.bottom + size * 0.35 && a.top > op.bottom - size * 0.6));
  const row = next.filter((a) => a.x0 < op.x1 && a.x1 > op.x0);
  for (let grown = row.length > 0; grown; ) {
    const more = next.filter((a) => !row.includes(a) && row.some((b) => a.x0 < b.x1 + size * 0.35 && a.x1 > b.x0 - size * 0.35));
    row.push(...more);
    grown = more.length > 0;
  }
  if (!row.length) return [];
  const [x0, x1] = [Math.min(...row.map((a) => a.x0)), Math.max(...row.map((a) => a.x1))];
  return Math.abs((x0 + x1) / 2 - middle) < size * 0.6 && x1 - x0 < size * 6 ? row : [];
}

function readRowsApart(atoms: Atom[], size: number): string[] {
  // Rows of an aligned equation don't overlap; anything that does can't be told apart safely
  const bands: { top: number; bottom: number; atoms: Atom[] }[] = [];
  for (const a of [...atoms].sort((p, q) => q.top - q.bottom - (p.top - p.bottom))) {
    const hits = bands.filter((b) => a.top > b.bottom + size * 0.12 && a.bottom < b.top - size * 0.12);
    if (!hits.length) bands.push({ top: a.top, bottom: a.bottom, atoms: [a] });
    else {
      const [first, ...others] = hits;
      for (const o of [{ top: a.top, bottom: a.bottom, atoms: [a] }, ...others]) {
        first.top = Math.max(first.top, o.top);
        first.bottom = Math.min(first.bottom, o.bottom);
        first.atoms.push(...o.atoms);
        if (bands.includes(o)) bands.splice(bands.indexOf(o), 1);
      }
    }
  }
  bands.sort((a, b) => b.top - a.top);
  return bands.map((b) => {
    const s = mainSize(b.atoms);
    if (s < size * 0.9) throw new Unreadable('loose row');
    const ys = b.atoms.filter((a) => a.size > s * 0.9 && a.kind === 'glyph').map((a) => a.y);
    if (ys.length && Math.max(...ys) - Math.min(...ys) > s * 0.55) throw new Unreadable('mixed rows');
    return readRow(b.atoms, mainBaseline(b.atoms, s), s);
  });
}

/** `inText`: a script may come first, because the letter it belongs to can be set as text. */
function readRow(input: Atom[], y: number, size: number, inText = false): string {
  let atoms = [...input].sort((a, b) => a.x0 - b.x0);

  // Limits over and under large operators, and under "max" or "lim"
  for (const op of atoms.filter((a) => a.kind === 'large' || (a.kind === 'word' && a.size > size * 0.9 && /^(?:max|min|sup|inf|lim|argmax|argmin)$/.test(a.tex)))) {
    const mid = (op.x0 + op.x1) / 2;
    const small = atoms.filter((a) => a !== op && (a.size < size * 0.9 || ((a.kind === 'glyph' || a.kind === 'word') && Math.abs(a.y - y) > size * 0.6)));
    const chain = (from: Atom[]): Atom[] => {
      const centre = from.length ? (Math.min(...from.map((a) => a.x0)) + Math.max(...from.map((a) => a.x1))) / 2 : 0;
      return from.length && Math.abs(centre - mid) < size * 0.6 ? from : [];
    };
    const reach = (up: boolean) => {
      const band = small.filter((a) => (up ? a.bottom > op.top - size * 0.35 : a.top < op.bottom + size * 0.35) && Math.abs((a.x0 + a.x1) / 2 - mid) < size * 4);
      // Follow neighbours outward from the middle
      const start = band.filter((a) => a.x0 < op.x1 + 1 && a.x1 > op.x0 - 1);
      const got = new Set(start);
      for (let grown = true; grown; ) {
        grown = false;
        for (const a of band)
          if (!got.has(a) && [...got].some((g) => a.x0 < g.x1 + 2 && a.x1 > g.x0 - 2)) {
            got.add(a);
            grown = true;
          }
      }
      return chain([...got]);
    };
    const over = op.kind === 'large' ? reach(true) : [];
    const under = reach(false);
    if (!over.length && !under.length) continue;
    const name = op.kind === 'large' ? op.tex : `\\${op.tex}`;
    const tex = `${name}${under.length ? `_{${readRows(under)}}` : ''}${over.length ? `^{${readRows(over)}}` : ''}`;
    // Pieces of a fraction whose bar is missing look like far-flung limits
    if (/\\quad/.test(tex)) throw new Unreadable('limits apart');
    const used = new Set([op, ...over, ...under]);
    atoms = [...atoms.filter((a) => !used.has(a)), { ...op, tex, kind: 'large' as const }].sort((a, b) => a.x0 - b.x0);
  }

  let tex = '';
  let end: number | null = null;
  let last: Atom | null = null;
  // The star of "y*" as a full-size sign, a little higher than the letters
  const isStar = (b: Atom) => b.tex === '*' && b.y - y > size * 0.12 && b.y - y < size * 0.6;
  // Author manuscripts of the NIH set indices as large as the letters, so only their height tells
  const isLargeScript = (b: Atom) => (b.kind === 'glyph' || b.kind === 'word') && ((b.y - y > size * 0.28 && b.y - y < size * (b.size < size * 0.95 ? 0.6 : 0.5)) || (y - b.y > size * (b.size < size * 0.95 ? 0.16 : 0.2) && y - b.y < size * 0.4));
  for (let i = 0; i < atoms.length; ) {
    const a = atoms[i];
    const isScript = (b: Atom) => (b.size < size * 0.88 || isLargeScript(b) || isStar(b)) && !(b.kind === 'box' && /^\\frac/.test(b.tex) && Math.abs(b.y - y) < size * 0.12) && !(/^[-+=]$/.test(b.tex) && b.size > size * 0.75 && Math.abs(b.y - y) < size * 0.2) && b.kind !== 'large' && b.kind !== 'big';
    if (isScript(a)) {
      // Everything small up to the next full-size piece, split into raised and lowered
      let j = i;
      const run: Atom[] = [];
      while (j < atoms.length && isScript(atoms[j])) run.push(atoms[j++]);
      const top = mainSize(run);
      const settled = run.filter((r) => r.size > top * 0.9);
      const up: Atom[] = [];
      const down: Atom[] = [];
      for (const r of run) {
        // A script of a script goes with the closest piece on its left
        const ref = r.size > top * 0.9 ? r : settled.filter((s) => s.x0 <= r.x0 + 0.5 && Math.abs(s.y - r.y) < top * 0.75).sort((p, q) => Number(Math.abs(p.y - r.y) > top * 0.5) - Number(Math.abs(q.y - r.y) > top * 0.5) || q.x1 - p.x1)[0] ?? r;
        (ref.y - y > size * 0.12 ? up : down).push(r);
      }
      if (down.some((d) => d.size > top * 0.9 && y - d.y < -size * 0.02) || up.some((u) => u.y - y > size * 1.1)) throw new Unreadable('script position');
      // Scripts need something to stand on; without it a piece has been misplaced
      if (inText && !tex) tex = '{}';
      else if (/(?:^|[+\-(])$/.test(tex)) throw new Unreadable('script without a base');
      if (down.length) tex += `_{${readRows(down)}}`;
      if (up.length) {
        const s = readRows(up);
        tex += /^'+$/.test(s) ? s : `^{${s}}`;
      }
      end = Math.max(...run.map((r) => r.x1));
      last = run[run.length - 1];
      i = j;
      continue;
    }
    if (a.kind !== 'big' && a.kind !== 'large' && a.kind !== 'box' && Math.abs(a.y - y) > size * 0.3) throw new Unreadable('off the line');
    if (a.kind === 'box' && Math.abs(a.y - y) > size * 0.45) throw new Unreadable('box off the line');
    const gap = end === null ? 0 : a.x0 - end;
    if (gap > size * 0.85) tex += '\\quad ';
    let piece = a.tex;
    if (a.kind === 'word') {
      if (FUNCTIONS.test(piece)) piece = `\\${piece} `;
      else {
        // Words set side by side form one phrase
        let phrase = piece;
        let j = i + 1;
        while (atoms[j]?.kind === 'word' && !isScript(atoms[j]) && atoms[j].x0 - atoms[j - 1].x1 < size * 0.6 && !FUNCTIONS.test(atoms[j].tex)) phrase += (atoms[j].x0 - atoms[j - 1].x1 > size * 0.12 ? ' ' : '') + atoms[j++].tex;
        piece = `\\text{${phrase}${atoms[j] && atoms[j].x0 - atoms[j - 1].x1 > size * 0.15 && atoms[j].size > size * 0.85 ? ' ' : ''}}`;
        if (last && gap > size * 0.18 && last.kind !== 'word' && /[\w})]$/.test(tex)) piece = piece.replace('{', '{ ');
        i = j - 1;
      }
    }
    tex += /\\[a-zA-Z]+$/.test(tex) && /^[a-zA-Z]/.test(piece) ? ` ${piece}` : piece;
    end = Math.max(end ?? -Infinity, atoms[i].x1);
    last = atoms[i];
    i++;
  }
  return tex.replace(/\\text\{arg\}\s*\\(max|min)/g, '\\operatorname*{arg$1}').trim();
}

/** Brackets that close before they open mean that glyphs were taken for others. */
function pairsUp(tex: string): boolean {
  if (/(?:[([]|\\\{)\\quad/.test(tex)) return false;
  let depth = 0;
  for (const m of tex.replace(/\\begin\{cases\}/g, '').matchAll(/\\[{}]|\\[a-zA-Z]+|[()[\]]/g)) {
    if (/^(?:[([]|\\\{|\\langle|\\lfloor|\\lceil)$/.test(m[0])) depth++;
    else if (/^(?:[)\]]|\\\}|\\rangle|\\rfloor|\\rceil)$/.test(m[0]) && --depth < 0) return false;
  }
  return depth === 0;
}

function balanced(tex: string): boolean {
  let depth = 0;
  for (const ch of tex.replace(/\\[{}]/g, '')) {
    if (ch === '{') depth++;
    else if (ch === '}' && --depth < 0) return false;
  }
  return depth === 0;
}
