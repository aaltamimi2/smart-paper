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

export const MATH_FONT = /CMMI|CMSY|CMEX|MSBM|MSAM|EUFM|EUSM|EURM|CMMIB|CMBSY|RSFS|STIX.?Math|Math(?!ew)|Symbol|MTMI|MTSY|MTEX|RMTMI|txsy|txmi|pxmi|pxsy|LMMath|NewTXMI|stmary|wasy|TeX_AMS|BBOLD|DSROM|ESINT/i;
export const ROMAN_MATH_FONT = /^(CMR|LMRoman|SFRM|CMBX|LMMathRoman)\d/i;
export const BIG_FONT = /CMEX|MTEX|LMMathExt|MathExtension/i;
const SYMBOL_FONT = /CMSY|CMBSY|MTSY|txsy|pxsy|LMMathSymbols/i;
const ITALIC_FONT = /CMMI|CMMIB|MTMI|RMTMI|txmi|pxmi|NewTXMI|LMMathItalic/i;

/** TeX's maths italic font puts Greek letters below code 32; some PDFs leave them unmapped. */
const ITALIC_LOW = ['\\Gamma', '\\Delta', '\\Theta', '\\Lambda', '\\Xi', '\\Pi', '\\Sigma', '\\Upsilon', '\\Phi', '\\Psi', '\\Omega', '\\alpha', '\\beta', '\\gamma', '\\delta', '\\epsilon', '\\zeta', '\\eta', '\\theta', '\\iota', '\\kappa', '\\lambda', '\\mu', '\\nu', '\\xi', '\\pi', '\\rho', '\\sigma', '\\tau', '\\upsilon', '\\phi', '\\chi', '\\psi', '\\omega', '\\varepsilon', '\\vartheta', '\\varpi', '\\varrho', '\\varsigma', '\\varphi'];

/** The first codes of TeX's extension font: brackets in growing sizes. */
const BIG_LOW = [...'()[]⌊⌋⌈⌉{}⟨⟩|‖/\\()()[]⌊⌋⌈⌉{}⟨⟩/\\'];

const TEX: Record<string, string> = {
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ϵ: '\\epsilon', ε: '\\varepsilon', ζ: '\\zeta', η: '\\eta', θ: '\\theta', ϑ: '\\vartheta', ι: '\\iota', κ: '\\kappa', λ: '\\lambda', μ: '\\mu', µ: '\\mu', ν: '\\nu', ξ: '\\xi', π: '\\pi', ϖ: '\\varpi', ρ: '\\rho', ϱ: '\\varrho', σ: '\\sigma', ς: '\\varsigma', τ: '\\tau', υ: '\\upsilon', φ: '\\varphi', ϕ: '\\phi', χ: '\\chi', ψ: '\\psi', ω: '\\omega',
  Γ: '\\Gamma', Δ: '\\Delta', '∆': '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Ξ: '\\Xi', Π: '\\Pi', Σ: '\\Sigma', Υ: '\\Upsilon', Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
  '−': '-', '–': '-', '∗': '*', '∥': '\\|', '‖': '\\|', '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⨁': '\\bigoplus', '⨂': '\\bigotimes',
  '∼': '\\sim', '~': '\\sim', '⊤': '\\top', '⊥': '\\perp', '≤': '\\leq', '≥': '\\geq', '⩽': '\\leq', '⩾': '\\geq', '≈': '\\approx', '≠': '\\neq', '≡': '\\equiv', '≃': '\\simeq', '≅': '\\cong', '∝': '\\propto', '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset', '⊆': '\\subseteq', '⊃': '\\supset', '⊇': '\\supseteq', '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset', '∖': '\\setminus',
  '∂': '\\partial', '∇': '\\nabla', '∞': '\\infty', '±': '\\pm', '∓': '\\mp', '×': '\\times', '÷': '\\div', '·': '\\cdot', '⋅': '\\cdot', '∙': '\\cdot', '∘': '\\circ', '◦': '\\circ', '⊙': '\\odot', '⊗': '\\otimes', '⊕': '\\oplus', '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '↦': '\\mapsto', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow', '↑': '\\uparrow', '↓': '\\downarrow',
  '∀': '\\forall', '∃': '\\exists', '¬': '\\neg', '∧': '\\wedge', '∨': '\\vee', '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', 'ℓ': '\\ell', 'ℏ': '\\hbar', 'ℜ': '\\Re', 'ℑ': '\\Im', '†': '\\dagger', '‡': '\\ddagger', '′': "'", '″': "''", '…': '\\dots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots', '≪': '\\ll', '≫': '\\gg', '≺': '\\prec', '≻': '\\succ', '⪯': '\\preceq', '⪰': '\\succeq', '∣': '|', '≜': '\\triangleq', '△': '\\triangle', '★': '\\star', '⋆': '\\star', '⊢': '\\vdash', '⊨': '\\models', '°': '^{\\circ}',
  '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '&': '\\&', _: '\\_', $: '\\$', '“': '``', '”': "''", '’': "'",
};
const DIRECT = /^[a-zA-Z0-9=<>+\-*/()[\],.;:!?|'"`]$/;
const ACCENT: Record<string, string> = { '˜': 'tilde', '̃': 'tilde', '~': 'tilde', 'ˆ': 'hat', '̂': 'hat', '^': 'hat', '¯': 'bar', '̄': 'bar', 'ˉ': 'bar', '⃗': 'vec', '˙': 'dot', '̇': 'dot', '¨': 'ddot', '̈': 'ddot', 'ˇ': 'check', '̌': 'check', '˘': 'breve' };
const UPRIGHT_FONT = /(?:Regular|Roman|SR|Regu)$/;
const FUNCTIONS = /^(?:log|ln|exp|sin|cos|tan|tanh|sinh|cosh|max|min|sup|inf|lim|det|dim|ker|arg|deg|gcd|Pr|cot|sec|csc|arcsin|arccos|arctan)$/;
const LARGE = /^\\(?:sum|prod|coprod|int|oint|bigcup|bigcap|bigoplus|bigotimes)$/;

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
  return g.str.replace(/[\u0000-\u001f]/g, (c) => BIG_LOW[c.charCodeAt(0)]).replace(/["h]/g, '[').replace(/[#i]/g, ']').replace(/[PX]/g, '∑').replace(/[QY]/g, '∏').replace(/[RZ]/g, '∫').replace(/[SU]/g, '⋃').replace(/[TV]/g, '⋂').replace(/[LM]/g, '⨁').replace(/[NO]/g, '⨂');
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
      ? { tex, x0: g.x + step * i, x1: g.x + step * (i + n), y: g.y - (g.size * tall) / 2 - g.size * 0.25, top: g.y, bottom: g.y - g.size * tall, size: g.size, kind: kind === 'glyph' ? 'big' : kind }
      : { tex, x0: g.x + step * i, x1: g.x + step * (i + n), y: g.y, top: g.y + g.size * 0.72, bottom: g.y - g.size * 0.21, size: g.size, kind };
  };
  const out: Atom[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (/\s/.test(ch) && !ITALIC_FONT.test(g.font)) continue;
    if (ch === ' ' || ch === '\u00a0') continue;
    const code = ch.codePointAt(0) as number;
    if (code < 32) {
      if (!ITALIC_FONT.test(g.font)) throw new Unreadable('unmapped glyph');
      out.push(make(bold(ITALIC_LOW[code], g.font), i, 1, 'glyph'));
      continue;
    }
    if (ch === '√') {
      out.push({ ...make('', i, 1, 'root'), top: g.y + 1, bottom: g.y - g.size });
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
    if (/\p{L}/u.test(ch) && ch.length === 1 && code < 0x250 && !ITALIC_FONT.test(g.font) && !SYMBOL_FONT.test(g.font) && !/MSBM|BBOLD|DSROM|RSFS|EUFM|EUSM/i.test(g.font) && !/Ital/i.test(g.font)) {
      // Upright letters: a whole word, such as "softmax"
      let j = i + 1;
      while (j < chars.length && /[\p{L}\-]/u.test(chars[j]) && !(chars[j] === '-' && !/\p{L}/u.test(chars[j + 1] ?? ''))) j++;
      const word = chars.slice(i, j).join('');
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

/** Reads a formula. `base` gives the text size and baseline when the formula sits in a sentence. */
export function layoutTex(glyphs: Glyph[], bars: Bar[], base?: { size: number; y: number }): string | null {
  try {
    const tex = read(glyphs.flatMap(toAtoms), bars, base);
    if (!tex || !balanced(tex) || (!base && !pairsUp(tex))) return null;
    // A star set as a full-size sign is a superscript too
    return tex.replace(/([A-Za-z])\*_(\{[^{}]*\})(?!\^)/g, '$1_$2^{*}');
  } catch (e) {
    if (e instanceof Unreadable) return null;
    throw e;
  }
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
  for (const bar of [...bars].sort((a, b) => a.x1 - a.x0 - (b.x1 - b.x0))) atoms = applyBar(atoms, bar);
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
      .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - mid) - Math.abs((b.x0 + b.x1) / 2 - mid))[0];
    if (!under) throw new Unreadable('stray accent');
    out[out.indexOf(under)] = { ...under, tex: `\\${accent.tex}{${under.tex}}`, top: under.top + accent.size * 0.2 };
    out.splice(out.indexOf(accent), 1);
  }
  return out;
}

function applyBar(atoms: Atom[], bar: Bar): Atom[] {
  const root = atoms.find((a) => a.kind === 'root' && Math.abs(a.x1 - bar.x0) < 2 && Math.abs(a.top - bar.y) < a.size * 0.35);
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
  if (!above.length || !below.length) return atoms; // some other line, such as an underline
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

const mainSize = (atoms: Atom[]) => Math.max(...atoms.map((a) => a.size));

function mainBaseline(atoms: Atom[], size: number): number {
  const main = atoms.filter((a) => a.size > size * 0.9 && a.kind !== 'big' && a.kind !== 'large');
  const from = main.length ? main : atoms;
  const count = new Map<number, number>();
  from.forEach((a) => count.set(Math.round(a.y * 2) / 2, (count.get(Math.round(a.y * 2) / 2) || 0) + (a.kind === 'box' ? 0.4 : 1)));
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
}

function readRows(atoms: Atom[], base?: { size: number; y: number }): string {
  const size = base?.size ?? mainSize(atoms);
  const main = atoms.filter((a) => a.size > size * 0.9 && a.kind !== 'big' && a.kind !== 'large' && a.kind !== 'box');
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
    const small = atoms.filter((a) => a !== op && a.size < size * 0.9);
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
  for (let i = 0; i < atoms.length; ) {
    const a = atoms[i];
    const isScript = (b: Atom) => b.size < size * 0.88 && !(b.kind === 'box' && /^\\frac/.test(b.tex) && Math.abs(b.y - y) < size * 0.12) && !(/^[-+=]$/.test(b.tex) && b.size > size * 0.75 && Math.abs(b.y - y) < size * 0.2) && b.kind !== 'large' && b.kind !== 'big';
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
        const ref = r.size > top * 0.9 ? r : settled.filter((s) => s.x0 <= r.x0 + 0.5 && Math.abs(s.y - r.y) < top * 0.75).sort((p, q) => q.x1 - p.x1)[0] ?? r;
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
        while (atoms[j]?.kind === 'word' && atoms[j].x0 - atoms[j - 1].x1 < size * 0.6 && !FUNCTIONS.test(atoms[j].tex)) phrase += (atoms[j].x0 - atoms[j - 1].x1 > size * 0.12 ? ' ' : '') + atoms[j++].tex;
        piece = `\\text{${phrase}${atoms[j] && atoms[j].x0 - atoms[j - 1].x1 > size * 0.18 && atoms[j].size > size * 0.9 ? ' ' : ''}}`;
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
