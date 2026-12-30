/** MathML as TeX, for pages that don't bring the TeX along. */
import { attr, ELEMENT, kids, tag } from './dom.ts';
import { ACCENTS, base, characters, FUNCTIONS, plainText } from './ommlToTex.ts';

const parts = (n: Node): Node[] => kids(n).filter((k) => k.nodeType === ELEMENT);
const words = (n: Node) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
const all = (n: Node) => parts(n).map(convert).join('');
const FACES: Record<string, string> = { bold: 'mathbf', 'bold-italic': 'mathbf', 'double-struck': 'mathbb', script: 'mathcal', fraktur: 'mathfrak' };
/** Signs that stand over or under a letter, besides accents */
const LINES: Record<string, [over: string, under: string]> = { '¯': ['overline', 'underline'], '‾': ['overline', 'underline'], _: ['overline', 'underline'], '―': ['overline', 'underline'], '⏞': ['overbrace', 'underbrace'], '⏟': ['overbrace', 'underbrace'] };
const LARGE_OPERATOR = /^\\(?:sum|prod|int|oint|iint|iiint|coprod|big[a-z]+|lim|limsup|liminf|max|min|sup|inf|arg|det|gcd|Pr)\s*$/;

/** A sign that names nothing, which browsers use to tell a product from a function */
const HIDDEN = /[\u2061-\u2064\u200b]/g;

function token(n: Node): string {
  const text = words(n).replace(HIDDEN, '');
  if (!text) return '';
  if (FUNCTIONS.test(text)) return `\\${text} `;
  const tex = characters(text);
  const face = FACES[attr(n, 'mathvariant')];
  if (face) return `\\${face}{${tex.trim()}}`;
  return tag(n) === 'mi' && /^[A-Za-z]{2,}$/.test(text) ? `\\operatorname{${text}}` : tex;
}

function scripts(n: Node, sub?: Node, sup?: Node): string {
  const [first] = parts(n);
  const below = sub ? convert(sub).trim() : '';
  const above = sup ? convert(sup).trim() : '';
  // A prime is a script of its own already
  const raised = /^(?:'|\\prime)+$/.test(above) ? "'".repeat(above.match(/'|\\prime/g)?.length ?? 1) : above && `^{${above}}`;
  return `${first ? base(convert(first).trim()) : '{}'}${below && `_{${below}}`}${raised}`;
}

function around(n: Node, under?: Node, over?: Node): string {
  const [first] = parts(n);
  const inside = first ? convert(first).trim() : '';
  if (LARGE_OPERATOR.test(inside)) return scripts(n, under, over);
  let tex = inside;
  const put = (mark: Node | undefined, at: 0 | 1) => {
    if (!mark) return;
    const sign = words(mark);
    const name = LINES[sign]?.[at] ?? (at === 0 ? ACCENTS[sign] : undefined);
    if (name) tex = `\\${name}{${tex}}`;
    else tex = at === 0 ? `\\overset{${convert(mark).trim()}}{${tex}}` : `\\underset{${convert(mark).trim()}}{${tex}}`;
  };
  put(over, 0);
  put(under, 1);
  return tex;
}

function convert(n: Node): string {
  const [a, b, c] = parts(n);
  switch (tag(n)) {
    case 'mi':
    case 'mn':
    case 'mo':
      return token(n);
    case 'mtext':
    case 'ms':
      return words(n) ? plainText(n.textContent?.replace(/\s+/g, ' ') ?? '') : '\\ ';
    case 'mspace':
      return parseFloat(attr(n, 'width')) >= 0.5 ? '\\quad ' : '';
    case 'mfrac':
      return attr(n, 'linethickness') === '0' ? `\\binom{${convert(a)}}{${convert(b)}}` : `\\frac{${a ? convert(a).trim() : ''}}{${b ? convert(b).trim() : ''}}`;
    case 'msqrt':
      return `\\sqrt{${all(n).trim()}}`;
    case 'mroot':
      return `\\sqrt[${b ? convert(b).trim() : ''}]{${a ? convert(a).trim() : ''}}`;
    case 'msup':
      return scripts(n, undefined, b);
    case 'msub':
      return scripts(n, b);
    case 'msubsup':
      return scripts(n, b, c);
    case 'mover':
      return around(n, undefined, b);
    case 'munder':
      return around(n, b);
    case 'munderover':
      return around(n, b, c);
    case 'mfenced': {
      const [open, close] = [attr(n, 'open') || '(', attr(n, 'close') || ')'].map((s) => characters(s).trim());
      return `\\left${open}${parts(n).map(convert).join(', ')}\\right${close}`;
    }
    case 'mtable':
      return `\\begin{matrix}${parts(n).map((row) => parts(row).map((cell) => all(cell).trim()).join(' & ')).join(' \\\\ ')}\\end{matrix}`;
    case 'semantics':
      return a ? convert(a) : '';
    case 'annotation':
    case 'annotation-xml':
    case 'mphantom':
      return '';
    default:
      return all(n);
  }
}

export const mathmlToTex = (math: Node): string => all(math).replace(/\s+/g, ' ').trim();
