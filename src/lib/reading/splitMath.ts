/**
 * Puts formulas back together that a page sets partly as mathematics and partly as text, so that
 * they are said as one: "$C_{P}/(1-$a)^3" is "C sub P over the quantity 1 minus a, cubed".
 */

const OPENERS = '([⟨';
const CLOSERS = ')]⟩';
const FUNCTION = /^(?:sin|cos|tan|sec|sech|cosh|sinh|tanh|exp|log|ln|erf|erfc|max|min)$/;
/** Units and short words, which are not two letters of a formula */
const NO_LETTERS = /^(?:[mkµμn]g|[mµμ][lL]|[nmckµμp]m|[mnµμpf]s|[mnµμ]M|kJ|eV|Hz|a[nst]|b[ey]|do|if|i[ns]|o[fnr]|to|we)$/i;
/** What typed mathematics is made of, apart from its letters */
const TYPED = /^[\p{L}\d\s()[\]⟨⟩|+\-−=/·×*.,′'^{}_~<>≤≥≈∂]*$/u;
/** A power, however its dollar signs fall; a larger number after a bracket is a citation */
const POWER = /^(?:\$|\{\}|\s(?=\$?\^))*\^(?:\{\s*(?:[-−]?\s*[1-6]|[-−]?\s*\d\s*\/\s*\d|[Tn])\s*\}|[-−]?[1-6](?!\d|[,.–−-]\d))/;
const LONGEST = 160;

interface Marked {
  /** The text without its dollar signs */
  chars: string;
  /** For each character, the number of its formula, or 0 for typed text */
  piece: number[];
}

function unmark(text: string): Marked {
  const piece: number[] = [];
  const parts = text.split('$');
  parts.forEach((part, i) => {
    for (let k = 0; k < part.length; k++) piece.push(i % 2 ? i : 0);
  });
  return { chars: parts.join(''), piece };
}

function mark({ chars, piece }: Marked): string {
  let out = '';
  for (let i = 0; i <= chars.length; i++) {
    const [last, now] = [piece[i - 1] ?? 0, piece[i] ?? 0];
    if (last !== now) out += last && now ? '$$' : '$';
    out += chars[i] ?? '';
  }
  return out;
}

/** Where the bracket that ends at `end` opens, or -1 */
function opening(chars: string, end: number): number {
  let depth = 0;
  for (let i = end; i >= Math.max(0, end - LONGEST); i--) {
    if (chars[i - 1] === '\\') continue;
    if (CLOSERS.includes(chars[i])) depth++;
    else if (OPENERS.includes(chars[i]) && --depth === 0) return i;
  }
  return -1;
}

/** Whether the typed parts between two places are letters, numbers and signs, not words */
function isMath({ chars, piece }: Marked, from: number, to: number): boolean {
  let typed = '';
  for (let i = from; i < to; i++) typed += piece[i] ? '\uE000' : chars[i];
  const parts = typed.split(/\uE000+/);
  return parts.every((part) => TYPED.test(part) && !/[.,]\s\p{Lu}/u.test(part) && (part.match(/\p{L}+/gu) ?? []).every((word) => FUNCTION.test(word) || (word.length < 3 && !NO_LETTERS.test(word))));
}

const asTex = (typed: string) => typed
  .replace(/(?<![\p{L}\d])(?:\p{Lu}{2}\d*|\p{Lu}\d+)(?![\p{L}\d])/gu, '\\text{$&}')
  .replace(/−/g, '-').replace(/·/g, '\\cdot ').replace(/×/g, '\\times ').replace(/(?<![\p{L}\\])(sin|cos|tan|sec|cosh|sinh|tanh|exp|log|ln|max|min)(?!\p{L})/gu, '\\$1 ');

/** One formula out of the characters between two places */
function join(marked: Marked, from: number, to: number): Marked {
  const id = Math.max(...marked.piece) + 1;
  let tex = '';
  let i = from;
  while (i < to) {
    let end = i;
    while (end < to && marked.piece[end] === marked.piece[i]) end++;
    const part = marked.chars.slice(i, end);
    tex += marked.piece[i] ? part : asTex(part);
    // "\cdot" and "k" stay apart
    if (/\\[a-zA-Z]+$/.test(tex)) tex += ' ';
    i = end;
  }
  // "\text{/(1+(|}" holds signs, not words
  tex = tex.replace(/\\text\{([^{}\p{L}]*[()|[\]][^{}\p{L}]*)\}/gu, '$1').replace(/(?<=[)\]⟩])\s*(?:\{\})?\s*(?=\^)/g, '');
  return {
    chars: marked.chars.slice(0, from) + tex + marked.chars.slice(to),
    piece: [...marked.piece.slice(0, from), ...Array<number>(tex.length).fill(id), ...marked.piece.slice(to)],
  };
}

/** The start of what is attached to a bracket without a space: "$\delta$T/(" */
function attachedBefore(marked: Marked, from: number): number {
  let start = from;
  while (start > 0 && (marked.piece[start - 1] || /[\p{L}\d/=|+−·)]/u.test(marked.chars[start - 1]))) start--;
  while (start < from && !isMath(marked, start, from)) start++;
  // Half a word or half a number is no part of the formula
  while (start < from && start > 0 && !marked.piece[start] && !marked.piece[start - 1] && /[\p{L}\d]/u.test(marked.chars[start]) && /[\p{L}\d.]/u.test(marked.chars[start - 1])) start++;
  // A bracket without its partner stays out
  const open: number[] = [];
  let balanced = start;
  for (let i = start; i < from; i++) {
    if (OPENERS.includes(marked.chars[i])) open.push(i);
    else if (CLOSERS.includes(marked.chars[i]) && open.pop() === undefined) balanced = i + 1;
  }
  return open.length ? open[open.length - 1] + 1 : balanced;
}

export function joinSplitFormulas(text: string): string {
  if (!/[)\]⟩]/.test(text) || !text.includes('$') || text.split('$').length % 2 === 0) return text;
  let marked = unmark(text);
  for (let i = 0; i < marked.chars.length; i++) {
    if (!CLOSERS.includes(marked.chars[i]) || marked.chars[i - 1] === '\\') continue;
    const from = opening(marked.chars, i);
    if (from < 0) continue;
    const rest = mark({ chars: marked.chars.slice(i + 1, i + 24), piece: marked.piece.slice(i + 1, i + 24) });
    const power = rest.match(POWER);
    let to = i + 1 + (power ? power[0].replace(/\$/g, '').length : 0);
    const piece = marked.piece.slice(from, to);
    const isSplit = piece.some((x) => x !== piece[0]);
    // Without a power, only a formula that holds one bracket of a pair is worth joining
    if (!isSplit || (!power && !marked.piece[from] && !marked.piece[i])) continue;
    if (!isMath(marked, from, to)) continue;
    // "[Na$]^{+}$" is an ion and "(5 $\mu$M)" a quantity
    if (!power && (/^\$?(?:\{\})?\^\{?[+-]/.test(rest) || /\\mu\s*(?:\\\w+\{)?[smgLMlN]\}?[)\]]?$/.test(marked.chars.slice(from, i)))) continue;
    let start = attachedBefore(marked, from);
    while (start > 0 && marked.piece[start] && marked.piece[start - 1] === marked.piece[start]) start--;
    while (to < marked.chars.length && marked.piece[to - 1] && marked.piece[to] === marked.piece[to - 1]) to++;
    // "(K − 1)/2"
    const below = mark({ chars: marked.chars.slice(to, to + 40), piece: marked.piece.slice(to, to + 40) }).match(/^\$?\/(?:\d+|\p{L}|\$[^$]+\$)(?![\p{L}\d^_/])/u);
    if (below) to += below[0].replace(/\$/g, '').length;
    // Brackets around all of it are the sentence's own: "($h_{z})$"
    if (!power && start === from && to === i + 1) {
      const before = marked.chars.length;
      marked.piece[from] = 0;
      marked.piece[i] = 0;
      if (marked.piece.slice(from + 1, i).some((x) => x)) marked = join(marked, from + 1, i);
      i += marked.chars.length - before;
      continue;
    }
    const length = marked.chars.length;
    const closes = to - i;
    marked = join(marked, start, to);
    i = Math.max(i, to - closes + marked.chars.length - length);
  }
  return mark(marked);
}
