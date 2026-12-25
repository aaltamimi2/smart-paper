/**
 * Says mathematics and units that were typed as ordinary text: "10⁻⁹ J", "O(n log n)", "x_i²",
 * "~7 MB/s". Word documents hold most of their mathematics this way, and so do many PDFs. Voices
 * skip or garble these signs, so they are put into words, the way `texToSpeech` says real equations.
 */

const RAISED: Record<string, string> = Object.fromEntries([...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱᵀᵃᵇᶜᵈᵉᵏᵐᵖᵗˣ'].map((c, i) => [c, [...'0123456789+-()niTabcdekmptx'][i]]));
const LOWERED: Record<string, string> = Object.fromEntries([...'₀₁₂₃₄₅₆₇₈₉₊₋₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'].map((c, i) => [c, [...'0123456789+-()aehijklmnoprstuvx'][i]]));
const UP = `[${Object.keys(RAISED).join('')}]`;
const DOWN = `[${Object.keys(LOWERED).join('')}]`;
const LETTER = 'A-Za-z\\p{Script=Greek}';
/** A letter that stands alone, as a variable does */
const VARIABLE = `(?<![\\p{L}\\p{N}_])(?:[ΔδΛλμ]?[${LETTER}])`;

/** Unit symbols and their names, [one, many]. Only read as units after a number. */
const PREFIXES: Record<string, string> = { f: 'femto', p: 'pico', n: 'nano', µ: 'micro', μ: 'micro', m: 'milli', c: 'centi', k: 'kilo', M: 'mega', G: 'giga', T: 'tera' };
const UNITS: Record<string, [string, string]> = {
  K: ['kelvin', 'kelvin'], W: ['watt', 'watts'], J: ['joule', 'joules'], V: ['volt', 'volts'], eV: ['electronvolt', 'electronvolts'], keV: ['kilo electronvolt', 'kilo electronvolts'],
  Å: ['angstrom', 'angstroms'], m: ['meter', 'meters'], g: ['gram', 'grams'], L: ['liter', 'liters'], Pa: ['pascal', 'pascal'], Hz: ['hertz', 'hertz'], kcal: ['kilocalorie', 'kilocalories'], mol: ['mole', 'moles'], min: ['minute', 'minutes'], rpm: ['r p m', 'r p m'],
  s: ['second', 'seconds'], h: ['hour', 'hours'], bar: ['bar', 'bar'], GB: ['gigabyte', 'gigabytes'], TB: ['terabyte', 'terabytes'], MB: ['megabyte', 'megabytes'], KB: ['kilobyte', 'kilobytes'], kB: ['kilobyte', 'kilobytes'],
};
const add = (symbols: string, name: string, prefixes: string) => {
  for (const p of prefixes) UNITS[p + symbols] = [`${PREFIXES[p]}${name}`, `${PREFIXES[p]}${name}s`];
};
add('s', 'second', 'fpnµμm');
add('m', 'meter', 'pnµμmck');
add('g', 'gram', 'nµμmk');
add('L', 'liter', 'nµμm');
add('M', 'molar', 'pnµμm');
add('J', 'joule', 'fpnµμmkM');
add('W', 'watt', 'nµμmkMG');
add('V', 'volt', 'µμmk');
add('Pa', 'pascal', 'kMG');
add('Hz', 'hertz', 'kMGT');
add('mol', 'mole', 'pnµμmk');
for (const [symbol, names] of Object.entries(UNITS)) if (/hertz|molar|pascal/.test(names[0])) UNITS[symbol] = [names[0], names[0]];

const UNIT = `(?:${Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|')})`;
const POWER: Record<string, string> = { '2': ' squared', '3': ' cubed' };
const NUMBER = '\\d(?:[\\d.,]*\\d)?';

const decode = (s: string, map: Record<string, string>) => [...s].map((c) => map[c] ?? c).join('');

/** What a raised part sounds like after its base */
function exponent(raw: string, base = ''): string {
  const e = raw.trim();
  if (POWER[e]) return POWER[e];
  if (/^[T⊤]$/.test(e) && !/\d$/.test(base)) return ' transpose';
  if (/^[-−]1$/.test(e) && /^[\p{Lu})]$/u.test(base)) return ' inverse';
  const said = e.replace(/^[-−–]/, 'negative ').replace(/^\+/, 'plus ').replace(/\s*\/\s*/g, ' over ').replace(/\s*[-−–]\s*/g, ' minus ').replace(/\s*\+\s*/g, ' plus ');
  return ` to the ${said}`;
}

/** Everything after `from` up to the bracket that closes the one before it, or -1 */
function closing(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

const ORDERS: Record<string, string> = { O: 'big O', o: 'little o', Θ: 'theta', Ω: 'omega', ω: 'little omega' };

/** "O(n log n)" is said "big O of n log n" */
function sayOrders(text: string): string {
  const m = text.match(/(?<![\p{L}\p{N}_])([OoΘΩω])\(/u);
  if (!m || m.index === undefined) return text;
  const inside = m.index + m[0].length;
  const end = closing(text, inside);
  if (end < 0) return text;
  return `${text.slice(0, m.index)}${ORDERS[m[1]]} of ${sayOrders(text.slice(inside, end))}${sayOrders(text.slice(end + 1))}`;
}

/** "kJ mol⁻¹" and "MB/frame" after a number */
function sayUnits(text: string): string {
  const power = `(?:\\^?[-−]?\\d|${UP}+)`;
  // Letters that also stand for thousands (100K) or decades (1990s) need a space before them
  const quantity = new RegExp(`(?<![\\p{L}\\p{N}_])(${NUMBER}${UP}*)(?:\\s?(?![sK](?!\\p{L}))|\\s)(${UNIT})(${power})?((?:\\s?/\\s?(?:${UNIT}|\\p{Ll}{3,})|[ ·⋅]${UNIT}(?:\\^?[-−]\\d|⁻${UP}+))(?:${power})?)*(?![\\p{L}\\p{N}_])`, 'gu');
  const raised = (p: string) => exponent(decode(p.replace('^', ''), RAISED));
  const density = new RegExp(`(?<=\\p{Ll}{3})/(${UNIT})(${power})?(?![\\p{L}\\p{N}_])`, 'gu');
  return text.replace(density, (_m, unit: string, p = '') => ` per ${UNITS[unit][0]}${p && raised(p)}`).replace(quantity, (all: string, n: string, unit: string, ...args: (string | number | undefined)[]) => {
    const [at, whole] = args.slice(-2) as [number, string];
    const rest = all.slice(n.length).trimStart().slice(unit.length);
    // "5 mm PVC" is said "5 millimeter PVC"
    const inverse = rest.match(new RegExp(`^(?:\\^?[-−]|⁻)(\\d|${UP}+)$`))?.[1];
    if (inverse) return `${n} per ${UNITS[unit][0]}${decode(inverse, RAISED) === '1' ? '' : raised(inverse)}`;
    const describes = !rest && /^\s\p{Lu}{2,}/u.test(whole.slice(at + all.length));
    let out = `${n} ${UNITS[unit][n === '1' || describes ? 0 : 1]}`;
    for (const [, slash, name, p = ''] of rest.matchAll(new RegExp(`(\\s?/\\s?|[ ·⋅])?(${UNIT}(?!\\p{Ll})|\\p{Ll}{3,})?(${power})?`, 'gu'))) {
      if (!name && !p) continue;
      const minus = /^(?:\^?[-−]|⁻)/.test(p);
      const size = p.replace(/^\^?[-−]|^⁻/, '');
      if (name) out += `${slash?.includes('/') || minus ? ' per' : ''} ${UNITS[name]?.[0] ?? name}`;
      if (size && !(minus && decode(size, RAISED) === '1' && name)) out += raised(minus && name ? size : p);
    }
    return out;
  });
}

export const GREEK: Record<string, string> = Object.fromEntries(
  'α alpha,β beta,γ gamma,δ delta,ε epsilon,ϵ epsilon,ζ zeta,η eta,θ theta,ι iota,κ kappa,λ lambda,μ mu,µ mu,ν nu,ξ xi,π pi,ρ rho,σ sigma,ς sigma,τ tau,υ upsilon,φ phi,ϕ phi,χ chi,ψ psi,ω omega,Γ gamma,Δ delta,∆ delta,Θ theta,Λ lambda,Ξ xi,Π pi,Σ sigma,Φ phi,Ψ psi,Ω omega'
    .split(',').map((s) => s.split(' ') as [string, string]),
);

const SIGNS: [RegExp, string][] = [
  [/≪/g, ' much less than '], [/≫/g, ' much greater than '], [/≲/g, ' at most about '], [/≳/g, ' at least about '],
  [/≠/g, ' is not equal to '], [/≡/g, ' is equivalent to '], [/∝/g, ' is proportional to '], [/∞/g, ' infinity '], [/∈/g, ' in '],
  [/[∑Σ](?=\s?[(\p{L}])/gu, ' the sum of '], [/∏/g, ' the product of '], [/∫/g, ' the integral of '], [/∂/g, ' partial '], [/∇/g, ' the gradient of '], [/√\s?/g, ' the square root of '],
  [/\s?(?:->|⇒|⟶)\s?/g, ' to '], [/\s?←\s?/g, ' becomes '], [/\s?↔\s?/g, ' to and from '], [/\s?⇌\s?/g, ' in equilibrium with '],
];

export function typedMathToSpeech(text: string): string {
  // Ordinary sentences have none of these
  if (!/[^\p{Script=Latin}\s.,;:!?'"“”‘’()[\]-]|(?<!\p{L})\p{L}\(/u.test(text)) return text;
  const variable = (after: string) => new RegExp(`(${VARIABLE})${after}`, 'gu');
  let out = sayOrders(sayUnits(text))
    .replace(/∇\s?[·⋅]\s?/g, ' the divergence of ')
    .replace(/∇\s?×\s?/g, ' the curl of ')
    // Subscripts: x_i, R_kl, x₁, and H₂O, which is not one
    .replace(variable('_(?:\\{([^{}]+)\\}|\\(([^()]+)\\)|([\\p{L}\\d]+))(?!_)'), (_m, v: string, ...subs: (string | undefined)[]) => {
      const sub = subs.slice(0, 3).find(Boolean) ?? '';
      return `${v} sub ${/^[i-n]{2,3}$/.test(sub) ? [...sub].join(' ') : sub}`;
    })
    .replace(new RegExp(`\\blog(${DOWN}+)`, 'g'), (_m, sub: string) => `log base ${decode(sub, LOWERED)}`)
    .replace(new RegExp(`(?<![\\p{L}\\p{N}_])([a-z\\p{Script=Greek}])(${DOWN}+)`, 'gu'), (_m, v: string, sub: string) => `${v} sub ${decode(sub, LOWERED)}`)
    .replace(new RegExp(`${DOWN}+`, 'g'), (sub) => decode(sub, LOWERED))
    // Superscripts, and a range of them: q²–q³
    .replace(new RegExp(`(?<=${UP})\\s?[–-]\\s?(?=[\\p{L}\\d])`, 'gu'), ' to ')
    .replace(/(?<=\p{N}|\)|[|∣]|(?<![\p{L}\p{N}])\p{L})\^(?:\(([^()]+)\)|\{([^{}]+)\}|([-−]?[\p{L}\p{N}]+))/gu, (_m, ...args: (string | number | undefined)[]) => {
      const [a, b, c, at] = args;
      return exponent(String(a ?? b ?? c), text ? String(args[4]).slice(0, at as number).slice(-1) : '');
    })
    .replace(new RegExp(`${UP}+`, 'gu'), (raw, at: number, all: string) => {
      const before = all.slice(0, at);
      const e = decode(raw, RAISED);
      if (/^\d*[+-]$/.test(e)) return ` ${e.replace('+', ' plus').replace('-', ' minus').trim()}`;
      // The mass number of an isotope, and a reference mark after a word
      if (!/[\p{L}\p{N})\]|]$/u.test(before)) return /^\p{Lu}/u.test(all.slice(at + raw.length)) ? `${e} ` : '';
      if (/^\d+$/.test(e) && /\p{L}{4,}$/u.test(before)) return '';
      return exponent(e, before.slice(-1));
    })
    .replace(/(\d)\s*×\s*(?=10 (?:to the|squared|cubed))/g, '$1 times ')
    .replace(/(?<=[\p{L})])\s*×\s*(?=[\p{L}(\d])|(?<=\d)\s*×\s*(?=\p{L}\b)/gu, ' times ');

  out = out
    .replace(/\)\s?\/\s?(?=[\p{L}(\d])/gu, ') over ')
    // H(n), log(x)
    .replace(new RegExp(`(?<![\\p{L}\\p{N}_])([A-Za-z])\\(([${LETTER}](?:,\\s?[${LETTER}])*)\\)`, 'gu'), '$1 of $2')
    .replace(/\b(log base \d+|log|ln|exp|sin|cos|tan|erfc?|max|min|sqrt)\(([^()]*)\)/g, '$1 of $2')
    // Fractions, but not I/O or and/or
    .replace(/\((\d+)\/(\d+)\)/g, ' $1 over $2 ')
    .replace(new RegExp(`(?<![\\p{L}\\p{N}_/])(\\d+|[Δδ]?[${LETTER}])\\s?/\\s?(?=[Δδ]?[${LETTER}](?![\\p{L}\\p{N}/]))`, 'gu'), (all: string, top: string, at: number, whole: string) =>
      /^\p{Lu}$/u.test(top) && /^[A-Z]/.test(whole.slice(at + all.length)) || top === 'w' ? all : `${top} over `)
    .replace(new RegExp(`(\\bof \\p{L}|\\b(?:squared|cubed|inverse|transpose)|\\bsub \\p{L}+)\\s?/\\s?(?=[\\p{L}(\\d])`, 'gu'), '$1 over ')
    .replace(/(\d\s(?:\p{Ll}+\s)?\p{Ll}{3,})\s?\/\s?(?=\p{Ll}{3,})/gu, '$1 per ')
    // Relations and signs
    .replace(/(?<=[\p{L}\p{N})])\s?≈\s?/gu, ' is about ')
    .replace(/(?<![=<>!:])\s?=\s?(?![=>])/g, ' equals ')
    .replace(/(^|[\s(\p{N}])<=\s?(?=[\p{N}.])/gu, '$1 at most ')
    .replace(/(^|[\s(\p{N}])>=\s?(?=[\p{N}.])/gu, '$1 at least ')
    // "<model>" in a command holds a name
    .replace(/<([\p{L}_]{2,})>/gu, '$1')
    .replace(/(?<![<=-])(?:\s<|(^|\()<|(?<=\p{L}|\d)<(?=\s?[\d.−]|\p{L}))\s?(?=[\p{L}\p{N}.(−+±\uE000])/gu, (_m, open: string | undefined) => `${open ?? ' '}less than `)
    .replace(/(?<![-=])(^|[\s(])>\s?(?=[\p{L}\p{N}.(−+±\uE000])/gu, '$1greater than ')
    .replace(/(^|[\s(|,])−(?=[\p{L}\p{N}.(\uE000])/gu, '$1negative ')
    .replace(/(equals |\()-(?=[\d.])/g, '$1negative ')
    .replace(/(?<=[\p{L})])\s?−\s?(?=[\p{L}\p{N}(])|\s−\s/gu, ' minus ')
    .replace(/(?<=[\p{L}\p{N})…])\s\+\s(?=[\p{L}\p{N}(…])/gu, ' plus ')
    .replace(/(?<=[\p{L})])\+(?=\p{L}\b)/gu, ' plus ')
    .replace(/[~∼]\s?(?=[\d.＄])/g, ' about ')
    .replace(/(?<=\d)\s?[–-]\s?(?=＄)/g, ' to ')
    .replace(/(\d)M\+/g, '$1 million plus')
    .replace(/(\d)(k?)\+(?![\d\p{L}])/gu, '$1$2 plus')
    .replace(/(^|[\s(,])\+(?=\d)/g, '$1plus ')
    // Two people's names, as in Bose–Einstein
    .replace(/(?<=\p{L})–(?=\p{Lu})/gu, '-')
    .replace(/(\d)k(?![\p{L}\p{N}])/gu, '$1 thousand')
    .replace(/(?<=thousand)\+(?=\d)/g, ' plus ')
    .replace(/(\d)\s?°(?!\s?[CF])/g, '$1 degrees')
    .replace(new RegExp(`(?<=(?<![\\p{L}\\p{N}])[${LETTER}])\\s?[·⋅]\\s?(?=[\\p{L}\\p{N}(])|(?<=[\\p{L}\\p{N})])\\s?[·⋅]\\s?(?=(?:\\d|[${LETTER}](?!\\p{L})))`, 'gu'), ' times ')
    .replace(/\s[·⋅]\s/g, ', ');
  for (const [sign, words] of SIGNS) out = out.replace(sign, words);
  // Greek letters that are not part of a Greek word
  return out.replace(/(?<!\p{Script=Greek})(?:(?<=\p{L})-)?([\p{Script=Greek}µ∆])(?!\p{Script=Greek}{2})(?:-(?=\p{L}))?/gu, (_m, c: string) => ` ${GREEK[c] ?? c} `);
}
