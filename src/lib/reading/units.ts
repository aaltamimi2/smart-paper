/** Units after a number, said in full: "2 μs" is "2 microseconds", "4 kJ mol⁻¹" is "4 kilojoules per mole". */

const NAMES: Record<string, string> = {
  nm: 'nanometer', 'μm': 'micrometer', mm: 'millimeter', cm: 'centimeter', km: 'kilometer', pm: 'picometer', Å: 'angstrom', m: 'meter',
  TB: 'terabyte', GB: 'gigabyte', MB: 'megabyte', KB: 'kilobyte', kB: 'kilobyte',
  fs: 'femtosecond', ps: 'picosecond', ns: 'nanosecond', 'μs': 'microsecond', ms: 'millisecond', s: 'second', min: 'minute', h: 'hour',
  kJ: 'kilojoule', J: 'joule', mJ: 'millijoule', 'μJ': 'microjoule', nJ: 'nanojoule', pJ: 'picojoule', fJ: 'femtojoule', MJ: 'megajoule', kcal: 'kilocalorie', eV: 'electronvolt', meV: 'millielectronvolt', keV: 'kiloelectronvolt', MeV: 'megaelectronvolt', GeV: 'gigaelectronvolt', TeV: 'teraelectronvolt',
  mol: 'mole', mmol: 'millimole', 'μmol': 'micromole', nmol: 'nanomole', pmol: 'picomole', kmol: 'kilomole',
  kg: 'kilogram', mg: 'milligram', 'μg': 'microgram', ng: 'nanogram', g: 'gram',
  mL: 'milliliter', ml: 'milliliter', 'μL': 'microliter', 'μl': 'microliter', nL: 'nanoliter', L: 'liter',
  Hz: 'hertz', kHz: 'kilohertz', MHz: 'megahertz', GHz: 'gigahertz', THz: 'terahertz',
  Pa: 'pascal', kPa: 'kilopascal', MPa: 'megapascal', GPa: 'gigapascal', bar: 'bar', atm: 'atmosphere',
  mV: 'millivolt', kV: 'kilovolt', V: 'volt', mA: 'milliamp', 'μA': 'microamp', mW: 'milliwatt', 'μW': 'microwatt', 'μV': 'microvolt', nW: 'nanowatt', kW: 'kilowatt', MW: 'megawatt', GW: 'gigawatt', W: 'watt', nN: 'nanonewton', pN: 'piconewton',
  kDa: 'kilodalton', Da: 'dalton', K: 'kelvin', M: 'molar', mM: 'millimolar', 'μM': 'micromolar', nM: 'nanomolar', pM: 'picomolar', rpm: 'r p m', wt: 'weight',
};
const SAME_IN_PLURAL = /(?:hertz|kelvin|molar|r p m|weight)$|^bar$/;
const UNIT = `(?:${Object.keys(NAMES).sort((a, b) => b.length - a.length).join('|')})`;
/** What a power sounds like; the sign is said as "per" */
const powerWords = (power: number) => ['', '', ' squared', ' cubed'][Math.abs(power)] ?? ` to the ${Math.abs(power)}`;

/** A unit with a power, set as a formula: "$\text{mol}^{-1}$" */
const RAISED = new RegExp(`\\$(?:\\\\(?:text|mathrm|mathring)\\{\\s*)?(${UNIT})\\}?\\^\\{?(-?)([1-3])\\}?\\$`, 'gu');
const MARKED = `\\uE002(-?)([abc])(${UNIT})\\uE003`;
const PER = `(?:\\s?\\/\\s?${UNIT}(?:\\^[23])?(?![\\p{L}\\d])|\\s?${MARKED.replace(/\((?!\?)/g, '(?:')})`;
const MEASURE = new RegExp(`(\\d|(?<=\\d⁻?[⁰¹²³⁴-⁹]*)[⁰¹²³⁴-⁹]|\\uE001|\\b(?:in|of|per)(?=\\s))([\\s-]?)(${UNIT})(?![\\p{L}\\d^.]\\p{L}|[\\p{L}\\d⁰¹²³⁴-⁹⁻]|\\s?[%⁻]| ${UNIT}[⁻^])(${PER}*)(?!(?:\\s?\\/\\s?${UNIT})?[⁰¹²³⁴-⁹⁻])`, 'gu');

const plural = (name: string) => (SAME_IN_PLURAL.test(name) ? name : `${name}s`);
const RING = '\\\\mathring\\s*\\{\\s*(?:\\\\(?:mathrm|text)\\{)?A\\}?\\s*\\}';
const tidyMu = (s: string) =>
  s.replace(/µ/g, 'μ').replace(new RegExp(`\\u212B|\\\\(?:AA|SIUnitSymbolAngstrom)(?![a-zA-Z])|\\\\r\\s?\\{A\\}|(?<=\\d(?:\\\\[,;:! ]|~|\\s)*(?:\\\\(?:mathrm|text)\\{\\s*)?)${RING}`, 'g'), 'Å');

/** Units that are read as such only in a compound: "5 N" or "10 A" alone may be anything */
const COMPOUND_NAMES: Record<string, string> = {
  ...NAMES,
  dm: 'decimeter', fm: 'femtometer', N: 'newton', mN: 'millinewton', 'μN': 'micronewton', kN: 'kilonewton', A: 'amp', nA: 'nanoamp', pA: 'picoamp', kA: 'kiloamp',
  S: 'siemens', mS: 'millisiemens', 'μS': 'microsiemens', nS: 'nanosiemens', F: 'farad', mF: 'millifarad', 'μF': 'microfarad', mC: 'millicoulomb', 'μC': 'microcoulomb',
  Ω: 'ohm', mΩ: 'milliohm', kΩ: 'kilohm', MΩ: 'megohm', mAh: 'milliamp hour', Ah: 'amp hour', Wh: 'watt hour', kWh: 'kilowatt hour', erg: 'erg', dyn: 'dyne',
  'μPa': 'micropascal', mPa: 'millipascal', hr: 'hour', yr: 'year', pg: 'picogram', dL: 'deciliter', dl: 'deciliter', nl: 'nanoliter', rad: 'radian', '°C': 'degree Celsius', U: 'unit', Torr: 'torr', cal: 'calorie', px: 'pixel',
};
const LENGTH = /^(?:[fpnμmcdk]?m|Å|px)$/;
const PLURALS: Record<string, string> = { '°C': 'degrees Celsius', mAh: 'milliamp hours', erg: 'ergs' };
const manyOf = (unit: string) => PLURALS[unit] ?? (/(?:siemens|torr)$/.test(COMPOUND_NAMES[unit]) ? COMPOUND_NAMES[unit] : plural(COMPOUND_NAMES[unit]));

export const SYMBOL = `(?:${Object.keys(COMPOUND_NAMES).sort((a, b) => b.length - a.length).join('|')})`;
/** A formula that holds nothing but units is written out between these, with its number in the text */
const [OPEN, CLOSE] = ['\uE004', '\uE005'];
const ENDS = '(?![\\p{L}\\d_^⁰¹²³⁴-⁹⁻{])';
const RAISED_BY = '(?:\\^?[-−⁻–](?:[1-3]|[¹²³])|\\^[234]|[²³])(?![\\p{L}\\d⁰¹²³⁴-⁹]|[.,/–-]\\d)';
const ONE = `(?:${OPEN}\\d+:)?${SYMBOL}(?:${RAISED_BY}|${ENDS})${CLOSE}?`;
const SPACE = `(?:\\s?(?:[·⋅∙]|\\$\\s*(?:\\\\(?:boldsymbol|mathbf)\\{)?\\\\cdot\\}?\\s*\\$)\\s?|\\s|(?<=${CLOSE})(?=${OPEN}))`;
const OVER = `\\s?\\/\\s?(?:${ONE}|\\(${ONE}(?:${SPACE}${ONE})+\\)|\\p{Ll}{3,}(?![\\p{L}\\d_^]))`;
/** "μm^2/s", "kJ mol^−1 nm^−2", "J/(mol K)", and "/nm^2" after a word */
const COMPOUND = new RegExp(`(?:(?<![\\p{L}_\\\\^°{/])${ONE}|(?<=\\p{L}{3}|\\d|\\$)\\s?\\/\\s?${ONE})(?:${OVER}|${SPACE}${ONE})*|\\$[^$]+\\$`, 'gu');
const PART = new RegExp(`(${SPACE}|\\s?\\/\\s?\\(?|^)(?:${OPEN}\\d+:)?(?:(${SYMBOL})(${RAISED_BY}|${ENDS})|(\\p{Ll}{3,}))${CLOSE}?`, 'gu');

const powerOf = (raised: string) => {
  const size = Number(raised.replace(/[^\d¹²³]/g, '').replace(/[¹²³]/, (c) => String(' ¹²³'.indexOf(c))) || 1);
  return /[-−⁻–]/.test(raised) ? -size : size;
};

/** "\mathrm{cm^{2}/s}" as typed text, or null when the formula holds more than units */
function typedUnits(tex: string): string | null {
  const typed = tex
    .replace(new RegExp(RING, 'g'), 'Å')
    .replace(/\\(?:mathrm|text|textrm|mathsf|rm|operatorname)(?![a-zA-Z])/g, ' ')
    .replace(/\\mu(?![a-zA-Z])[\s{]*/g, 'μ')
    .replace(/\^\s*\{\s*([-−]?)\s*(\d)\s*\}/g, '^$1$2')
    .replace(/[{}~]|\\[,;:! ]/g, ' ')
    .replace(/\\cdot(?![a-zA-Z])/g, '·')
    .replace(/\s+(?=[\^/·])|(?<=[/·])\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return new RegExp(`^${ONE}(?:${OVER}|${SPACE}${ONE})*$`, 'u').test(typed) ? typed : null;
}

/**
 * Says units that are raised, divided or multiplied, however the paper sets them: "1.74 μm^2/s" is
 * "1.74 micrometers squared per second". A raised number after a unit of anything but length is a
 * citation ("for 10 min^3"), unless it stands below the line ("m/s^2").
 */
function sayCompounds(text: string): string {
  const formulas: string[] = [];
  const typed = text
    .replace(new RegExp(`(?<![\\p{L}_\\\\])(${SYMBOL})\\s?\\$\\s*(?:\\{\\s*\\})?\\s*\\^\\s*\\{?\\s*([-−]?\\s*[1-3])\\s*\\}?\\s*\\$`, 'gu'), (_m, unit: string, power: string) => `${unit}^${power.replace(/\s/g, '')}`)
    .replace(/\$([^$]+)\$/g, (all, tex: string) => {
      const [, open, inside, close] = tex.trim().match(/^(\(?)(.*?)(\)?)$/s)!;
      const units = open || close ? !!open === !!close && typedUnits(inside) : typedUnits(tex);
      if (!units) return all;
      formulas.push(all);
      return `${open}${OPEN}${formulas.length - 1}:${units}${CLOSE}${close}`;
    });
  return typed
    .replace(COMPOUND, (all, ...args) => (all.startsWith('$') ? all : sayCompound(all, args.at(-1), args.at(-2))))
    .replace(new RegExp(`(\\(?)${OPEN}(\\d+):[^${CLOSE}]*${CLOSE}(\\)?)`, 'g'), (_m, open: string, i: string, close: string) => (/^\$\s*\(/.test(formulas[Number(i)]) ? formulas[Number(i)] : `${open}${formulas[Number(i)]}${close}`));
}

function sayCompound(all: string, text: string, at: number): string {
  if (all.split(OPEN).length !== all.split(CLOSE).length) return all;
  const lead = text.slice(0, at);
  const after = text.slice(at + all.length);
  const parts = [...all.matchAll(PART)].map((m) => ({ text: m[0], below: m[1].includes('/'), times: /[·⋅∙]|cdot/.test(m[1]), unit: m[2] as string | undefined, raised: m[3] ?? '', word: m[4] as string | undefined, end: m.index + m[0].length }));
  // All in the bracket of "J/(mol K)" stands below the line
  let bracket = false;
  for (const part of parts) {
    if (/\(/.test(part.text)) bracket = true;
    else if (bracket) part.below = true;
    if (all[part.end] === ')') bracket = false;
  }
  // "kcal/mol·Å" is per mole per angstrom
  for (const [i, part] of parts.entries()) if (part.times && parts[i - 1]?.below && powerOf(part.raised) > 0) part.below = true;
  // "5 nm^2 V" ends at the power; a citation mark ends the units too
  let end = 0;
  for (const [i, part] of parts.entries()) {
    const power = powerOf(part.raised);
    const isLength = LENGTH.test(part.unit!) && (power < 4 || part.times || part.below);
    const cited = part.raised.startsWith('^') && power > 0 && !(isLength || (part.unit === 's' && (part.below || (power > 1 && /^[-−⁻–]/.test(parts[i + 1]?.raised ?? '')))));
    if (cited) {
      if (i === 0 || part.below) return all;
      break;
    }
    if (part.raised || part.below || part.times) end = i + 1;
  }
  const used = parts.slice(0, end);
  const last = used.at(-1);
  if (!last) return all;
  let rest = all.slice(last.end);
  if (rest.startsWith(')')) rest = rest.slice(1);
  if (rest.includes(CLOSE) !== rest.includes(OPEN)) return all;
  // "UL-94 V-1" is a grade, and an "A" that is raised lost the ring of its "Å"
  if (used.length === 1 && last.unit?.length === 1 && last.unit !== 'Å' && /^[-−–]/.test(last.raised)) return all;
  if (used.some((p) => p.unit === 'A' && p.raised)) return all;
  // "5 min−2 h" is a range
  if (/^[-−–]\d$/.test(last.raised) && new RegExp(`^\\s?(?:${SYMBOL}${ENDS}|%)`, 'u').test(rest + after)) return all;

  const quantity = /(?:[\d⁰¹²³⁴-⁹]|\d\s?\))\s?-?$/.test(lead) || (/[\d}]\s*(?:\\[,;:! ]|~)*\s*\$\s?$/.test(lead) && !/_\{?[^{}\s]*\}?\s*\$\s?$/.test(lead));
  if (quantity && /\b(?:Figs?\.?|Figures?|Tables?|Tab\.|Sections?|Eqs?\.?|Equations?|Panels?)\s*[\d.,\s]*$/i.test(lead)) return all;
  const isPlain = used.every((p) => !p.raised);
  // "$N_{\text{eff}}$/N" divides by N
  if (isPlain && all.startsWith('/') && lead.endsWith('$') && used[0].unit?.length === 1 && used[0].unit !== 'L') return all;
  // "p.R1205L/C" is a mutation, "2 S/L contacts" are kinds of contact
  if (isPlain && quantity && (/\p{L}[\d.,]+$/u.test(lead) || (/^.\/.$/u.test(all) && !/^(?:[mgKLVNJWAFCU]\/[shgm]|[gJU]\/L|[JW]\/K|S\/m)$/.test(all)))) return all;
  const lone = used.filter((p) => p.unit && p.unit.length === 1 && p.unit !== 'Å').length;
  const others = used.length - lone;
  if (!quantity) {
    const inBrackets = /[([]\s?$/.test(lead) && /^\s?[)\]]/.test(rest + after);
    const named = /\b(?:in|of|per|by)\s$/.test(lead);
    const certain = others > 0 && used.some((p) => p.raised);
    const known = used.length === 1 ? used[0].unit === 's' && !isPlain && (inBrackets || named || /\p{Ll}{3}\s$/u.test(lead)) : inBrackets || named ? others > 0 || !isPlain || /^(?:m\/s|g\/L|K\/s|L\/h|V\/s)$/.test(all) : used.length > 2 && !isPlain && used.every((p) => p.unit);
    if (!certain && !known) return all;
  }
  // "40K" and "2m^2" may be thousands and mathematics
  else if (lone === 1 && others === 0 && /\d$/.test(lead)) return all;
  if (used.some((p) => p.word) && used.length === 1) return all;

  const single = /-$/.test(lead) || /(?:^|[^\d.,^{⁻−-])1\$?\s?$/.test(lead) || /\bper\s$/.test(lead);
  const isAbove = (p: (typeof used)[number]) => !p.below && powerOf(p.raised) > 0;
  const lastAbove = used.lastIndexOf(used.filter(isAbove).at(-1)!);
  const words = used.map((part, i) => {
    const power = powerOf(part.raised);
    const size = powerWords(power);
    if (part.word) return `per ${part.word === 'vol' ? 'volume' : part.word}`;
    const name = COMPOUND_NAMES[part.unit!];
    if (!isAbove(part)) return `per ${name}${size}`;
    return `${i === lastAbove && !single ? manyOf(part.unit!) : name}${size}`;
  });
  // Spectroscopists say "1650 inverse centimeters"
  if (quantity && used.length === 1 && used[0].unit === 'cm' && powerOf(used[0].raised) === -1) words[0] = `inverse ${single ? 'centimeter' : 'centimeters'}`;
  const gap = lead && !/[\s([-]$/.test(lead) ? ' ' : '';
  return `${gap}${words.join(' ')}${/^[\p{L}\d]/u.test(rest || after) ? ' ' : ''}${rest}`;
}

/** Brings "$\mu$m" and "$\text{mol}^{-1}$" into one form, before formulas are taken out of the text. */
export function markUnits(text: string): string {
  const tidy = tidyMu(text)
    .replace(/(\d)\\text\{-\}(?=\\mu)/g, '$1')
    .replace(/[°∘]\s?(?=C(?![\p{L}\d]))/gu, '°')
    .replace(/\$\s*\\mu\s*\$\s?\$(?=\s*(?:\\(?:text|mathrm)\{\s*)?[smgLlMAJWV]\}?\s*\^)/g, '$\\mu ')
    .replace(/(\\mu)\s*\$\s?\$\s*(?=(?:\\(?:text|mathrm)\{\s*)?[smgLlMAJWV]\}?\s*\^)/g, '$ $$$1 ')
    .replace(/\$\\mu\s*(?:\\(?:text|mathrm)\{\s*)?([smgLlMAJWV]|mol)\}?\$/g, 'μ$1')
    .replace(/\$\\mu\$\s?(?=(?:[smgLlMAJWV]|mol)(?![\p{L}\d]))/gu, 'μ')
    .replace(/(\d\s?)\$\\mu\$\s?(?=[FNCS](?![\p{L}\d]))/gu, '$1μ')
    .replace(/\\mu\s*\$\s?(?=(?:[smgLlMAJWV]|mol)(?![\p{L}\d]))/gu, '$ μ')
    .replace(new RegExp(`(?<=\\d\\s?)\\$\\s*(?:\\\\(?:text|mathrm)\\{\\s*)?(?:Å|${RING})\\s*\\}?\\s*\\$`, 'g'), 'Å')
    .replace(/(\d\s?)([mμn])\s(?=M\b)/g, '$1$2')
    .replace(/(\d\s?)([mμn])\s?\$M\^\{-1\}\$/g, '$1$2M^-1');
  return sayCompounds(tidy)
    .replace(RAISED, (m, unit: string, minus: string, power: string, at: number, all: string) => (minus || unit.length > 1 || /\d\s?$/.test(all.slice(0, at)) ? `\uE002${minus}${' abc'[Number(power)]}${unit}\uE003` : m));
}

/** Says the units; formulas are already replaced by placeholders that end in U+E001. */
export function sayUnits(text: string): string {
  return text
    .replace(MEASURE, (m, before: string, gap: string, unit: string, rest: string, at: number, all: string) => {
      const lone = unit.length === 1;
      const digit = /[\d⁰¹²³⁴-⁹]/.test(before);
      // One letter is a unit only after a number: "303 K" and "12V", but not "40K", "1990s", "C3h" or "Figure 3 h"
      const isClose = !gap && !/[KMs]/.test(unit) && /(?<![\p{L}\d_])\d[\d.,]*$/u.test(all.slice(0, at + 1));
      if (lone && unit !== 'Å' && !(digit && (gap === ' ' || isClose)) && !(rest && (digit || before === '\uE001'))) return m;
      if (!digit && before !== '\uE001' && !rest) return m;
      const lead = all.slice(0, at + 1);
      if (lone && /\b(?:Figs?\.?|Figures?|Tables?|Tab\.|Sections?|Eqs?\.?|Equations?)\s*[\d.,\s]*$/.test(lead)) return m;
      // "8 K tokens" are thousands
      if (/^[KM]$/.test(unit) && /^\s+(?:tokens|steps|images|parameters|examples|samples|iterations|sentences|words|pairs)\b/.test(all.slice(at + m.length))) return `${before}${unit}`;
      const one = gap === '-' || (!rest && /^\s\p{Lu}{2,}/u.test(all.slice(at + m.length))) || /(?:^|[^\d.,])1$/.test(lead);
      const name = NAMES[unit];
      return `${before}${gap === '-' ? '-' : ' '}${one ? name : plural(name)}${sayPer(rest)}`;
    })
    // What is left of raised units stands on its own
    .replace(new RegExp(`\\s?${MARKED}`, 'gu'), (_m, minus: string, power: string, unit: string) => `${minus ? ' per' : ''} ${minus ? NAMES[unit] : plural(NAMES[unit])}${powerWords(' abc'.indexOf(power))}`)
    .replace(/(?<=[\p{L}\d])\/(Å|nm|μm|cm|mL|ml)(?:\^([23]))?(?![\p{L}\d⁰¹²³⁴-⁹⁻])/gu, (_m, unit: string, power?: string) => ` per ${NAMES[unit]}${powerWords(Number(power ?? 1))}`)
    .replace(new RegExp(`(?<=\\p{Ll}{3})\\/(${UNIT})([²³]?)(?![\\p{L}\\d_])`, 'gu'), (_m, unit: string, power: string) => ` per ${NAMES[unit]}${powerWords(powerOf(power))}`)
    .replace(/(\d|\s)Å(?!\p{L})/gu, '$1 angstroms');
}

function sayPer(rest: string): string {
  return rest.replace(new RegExp(`\\s?\\/\\s?(${UNIT})(?:\\^([23]))?`, 'gu'), (_m, unit: string, power?: string) => ` per ${NAMES[unit]}${powerWords(Number(power ?? 1))}`);
}

const TEX_SPACE = '(?:\\\\[,;:! ]|~|\\s|\\\\cdot(?![a-zA-Z])|·|\\{\\}|\\/)';
const TEX_POWER = '(?:\\^(?:\\{\\s*[-−]?\\s*\\d\\s*\\}|\\d))';
const TEX_NAME = `(?:\\\\mu\\s*[a-zA-Z]+|${SYMBOL})`;
const TEX_FACTOR = `${TEX_NAME}${TEX_POWER}?`;
const TEX_GROUP = `(?:\\\\(?:mathrm|text|textrm|mathsf|operatorname)\\{\\s*${TEX_FACTOR}(?:${TEX_SPACE}+${TEX_FACTOR})*\\s*\\}|Å)${TEX_POWER}?`;
/** Units set upright in a formula, after a number: "5.2\,\mathrm{kcal\,mol^{-1}}" */
const TEX_UNITS = new RegExp(`(\\d|\\})(${TEX_SPACE}*)(${TEX_GROUP}(?:${TEX_SPACE}*${TEX_GROUP})*)(?![a-zA-Z_])`, 'gu');
const FACTOR = new RegExp(`(\\/?)(${TEX_NAME})(${TEX_POWER}?)`, 'gu');

/** Replaces the units of a formula by their names, as text for `texToSpeech`. */
export function sayTexUnits(tex: string): string {
  return tidyMu(tex).replace(/\\mu\s*\\(mathrm|text|textrm|mathsf)\{\s*(?=(?:[smgLlMAJWVFCNS]|mol|Pa|eV|Hz)\s*\})/g, '\\$1{\\mu ').replace(TEX_UNITS, (all: string, before: string, gap: string, units: string, at: number, whole: string) => {
    const upright = units
      .replace(/\\(?:mathrm|text|textrm|mathsf|operatorname)\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1 ')
      .replace(new RegExp(TEX_SPACE, 'g'), (space) => (space === '/' ? '/' : ' '))
      .replace(/\s+(?=[\^/])|(?<=\/)\s+/g, '');
    const factors = [...upright.matchAll(FACTOR)];
    const power = (p: string) => Number(p.replace(/[^\d−-]/g, '').replace('−', '-') || 1);
    const lead = whole.slice(0, at + 1);
    // x_{\text{min}}, and "}" that closes a subscript, are no quantities; \times 10^{5} is one
    if (before === '}' && !/\d\s*\}$/.test(lead)) return all;
    if (before === '}' && !/(?:^|[^\d.])10\s*\^\s*\{\s*[-−]?\s*\d+\s*\}$/.test(lead)) return all;
    const one = /(?:^|[^\d.,}])1$/.test(lead);
    // "5 N" or "10 A" alone may be anything
    const lone = factors.length === 1 && factors[0][2].length === 1;
    const said = factors.map(([, slash, symbol, raised], i) => {
      const unit = symbol.replace(/\\mu\s*/, 'μ');
      const name = (lone ? NAMES : COMPOUND_NAMES)[unit];
      if (!name) return null;
      const p = power(raised);
      const per = slash === '/' || p < 0;
      return `${per ? 'per ' : ''}${i === 0 && !per && !one ? manyOf(unit) : name}${powerWords(p)}`;
    });
    return said.includes(null) ? all : `${before}${gap}\\text{ ${said.join(' ')} }`;
  });
}
