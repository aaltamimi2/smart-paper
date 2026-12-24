/** Units after a number, said in full: "2 μs" is "2 microseconds", "4 kJ mol⁻¹" is "4 kilojoules per mole". */

const NAMES: Record<string, string> = {
  nm: 'nanometer', 'μm': 'micrometer', mm: 'millimeter', cm: 'centimeter', km: 'kilometer', pm: 'picometer', Å: 'angstrom', m: 'meter',
  fs: 'femtosecond', ps: 'picosecond', ns: 'nanosecond', 'μs': 'microsecond', ms: 'millisecond', s: 'second', min: 'minute', h: 'hour',
  kJ: 'kilojoule', J: 'joule', mJ: 'millijoule', 'μJ': 'microjoule', kcal: 'kilocalorie', eV: 'electronvolt', meV: 'millielectronvolt', keV: 'kiloelectronvolt', MeV: 'megaelectronvolt', GeV: 'gigaelectronvolt', TeV: 'teraelectronvolt',
  mol: 'mole', mmol: 'millimole', 'μmol': 'micromole', nmol: 'nanomole',
  kg: 'kilogram', mg: 'milligram', 'μg': 'microgram', ng: 'nanogram', g: 'gram',
  mL: 'milliliter', ml: 'milliliter', 'μL': 'microliter', 'μl': 'microliter', L: 'liter',
  Hz: 'hertz', kHz: 'kilohertz', MHz: 'megahertz', GHz: 'gigahertz',
  Pa: 'pascal', kPa: 'kilopascal', MPa: 'megapascal', GPa: 'gigapascal', bar: 'bar', atm: 'atmosphere',
  mV: 'millivolt', kV: 'kilovolt', V: 'volt', mA: 'milliamp', 'μA': 'microamp', mW: 'milliwatt', 'μW': 'microwatt', 'μV': 'microvolt', W: 'watt', nN: 'nanonewton', pN: 'piconewton',
  kDa: 'kilodalton', Da: 'dalton', K: 'kelvin', M: 'molar', mM: 'millimolar', 'μM': 'micromolar', nM: 'nanomolar', rpm: 'rpm', wt: 'weight',
};
const SAME_IN_PLURAL = /^(?:hertz|kilohertz|megahertz|gigahertz|kelvin|molar|millimolar|micromolar|nanomolar|rpm|bar|weight)$/;
const UNIT = `(?:${Object.keys(NAMES).sort((a, b) => b.length - a.length).join('|')})`;
const POWER: Record<string, string> = { a: '', b: ' squared', c: ' cubed' };

/** A unit with a power, set as a formula: "$\text{mol}^{-1}$" */
const RAISED = new RegExp(`\\$(?:\\\\(?:text|mathrm|mathring)\\{\\s*)?(${UNIT})\\}?\\^\\{?(-?)([1-3])\\}?\\$`, 'gu');
const MARKED = `\\uE002(-?)([abc])(${UNIT})\\uE003`;
const PER = `(?:\\s?\\/\\s?${UNIT}(?:\\^[23])?(?![\\p{L}\\d])|\\s?${MARKED.replace(/\((?!\?)/g, '(?:')})`;
const MEASURE = new RegExp(`(\\d|\\uE001|\\b(?:in|of|per)(?=\\s))([\\s-]?)(${UNIT})(?![\\p{L}\\d^.]\\p{L}|[\\p{L}\\d⁰¹²³⁴-⁹⁻]|\\s?[%⁻]| ${UNIT}[⁻^])(${PER}*)(?!(?:\\s?\\/\\s?${UNIT})?[⁰¹²³⁴-⁹⁻])`, 'gu');

const plural = (name: string) => (SAME_IN_PLURAL.test(name) ? name : `${name}s`);
const tidyMu = (s: string) => s.replace(/µ/g, 'μ').replace(/\u212B/g, 'Å');

/** Brings "$\mu$m" and "$\text{mol}^{-1}$" into one form, before formulas are taken out of the text. */
export function markUnits(text: string): string {
  return tidyMu(text)
    .replace(/\$\\mu\s*(?:\\(?:text|mathrm)\{\s*)?([smgLlMAJWV]|mol)\}?\$/g, 'μ$1')
    .replace(/\$\\mu\$\s?(?=(?:[smgLlMAJWV]|mol)(?![\p{L}\d]))/gu, 'μ')
    .replace(/\\mu\s*\$\s?(?=(?:[smgLlMAJWV]|mol)(?![\p{L}\d]))/gu, '$ μ')
    .replace(/(\d\s?)([mμn])\s(?=M\b)/g, '$1$2')
    .replace(/(\d\s?)([mμn])\s?\$M\^\{-1\}\$/g, '$1\uE002-a$2M\uE003')
    .replace(RAISED, (m, unit: string, minus: string, power: string, at: number, all: string) => (minus || unit.length > 1 || /\d\s?$/.test(all.slice(0, at)) ? `\uE002${minus}${' abc'[Number(power)]}${unit}\uE003` : m));
}

/** Says the units; formulas are already replaced by placeholders that end in U+E001. */
export function sayUnits(text: string): string {
  return text
    .replace(MEASURE, (m, before: string, gap: string, unit: string, rest: string, at: number, all: string) => {
      const lone = unit.length === 1;
      const digit = /\d/.test(before);
      // One letter is a unit only after a number and a space: "303 K", but not "40K" or "Figure 3 h"
      if (lone && unit !== 'Å' && !(digit && gap === ' ') && !(rest && (digit || before === '\uE001'))) return m;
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
    .replace(new RegExp(`\\s?${MARKED}`, 'gu'), (_m, minus: string, power: string, unit: string) => `${minus ? ' per' : ''} ${minus ? NAMES[unit] : plural(NAMES[unit])}${POWER[power]}`)
    .replace(/(?<=[\p{L}\d])\/(Å|nm|μm|cm|mL|ml)(?:\^([23]))?(?![\p{L}\d⁰¹²³⁴-⁹⁻])/gu, (_m, unit: string, power?: string) => ` per ${NAMES[unit]}${POWER[' abc'[Number(power ?? 1)]]}`)
    .replace(/(\d|\s)Å(?!\p{L})/gu, '$1 angstroms');
}

function sayPer(rest: string): string {
  return rest
    .replace(new RegExp(`\\s?\\/\\s?(${UNIT})(?:\\^([23]))?`, 'gu'), (_m, unit: string, power?: string) => ` per ${NAMES[unit]}${POWER[' abc'[Number(power ?? 1)]]}`)
    .replace(new RegExp(`\\s?${MARKED}`, 'gu'), (_m, minus: string, power: string, unit: string) => `${minus ? ' per' : ''} ${minus ? NAMES[unit] : plural(NAMES[unit])}${POWER[power]}`);
}

const TEX_SPACE = '(?:\\\\[,;:! ]|~|\\s|\\\\cdot(?![a-zA-Z])|·|\\{\\}|\\/)';
const TEX_POWER = '(?:\\^(?:\\{\\s*[-−]?\\s*\\d\\s*\\}|\\d))';
const TEX_NAME = `(?:\\\\mu\\s*[a-zA-Z]+|${UNIT})`;
const TEX_FACTOR = `${TEX_NAME}${TEX_POWER}?`;
const TEX_GROUP = `\\\\(?:mathrm|text|textrm|mathsf|operatorname)\\{\\s*${TEX_FACTOR}(?:${TEX_SPACE}+${TEX_FACTOR})*\\s*\\}${TEX_POWER}?`;
/** Units set upright in a formula, after a number: "5.2\,\mathrm{kcal\,mol^{-1}}" */
const TEX_UNITS = new RegExp(`(\\d|\\})(${TEX_SPACE}*)(${TEX_GROUP}(?:${TEX_SPACE}*${TEX_GROUP})*)(?![a-zA-Z_])`, 'gu');
const FACTOR = new RegExp(`(\\/?)(${TEX_NAME})(${TEX_POWER}?)`, 'gu');

/** Replaces the units of a formula by their names, as text for `texToSpeech`. */
export function sayTexUnits(tex: string): string {
  if (!/\\(?:mathrm|text|textrm|mathsf|operatorname)\{/.test(tex)) return tex;
  return tidyMu(tex).replace(TEX_UNITS, (all: string, before: string, gap: string, units: string, at: number, whole: string) => {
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
    const said = factors.map(([, slash, symbol, raised], i) => {
      const name = NAMES[symbol.replace(/\\mu\s*/, 'μ')];
      if (!name) return null;
      const p = power(raised);
      const per = slash === '/' || p < 0;
      const size = POWER[' abc'[Math.abs(p)]] ?? '';
      return `${per ? 'per ' : ''}${i === 0 && !per && !one ? plural(name) : name}${size}`;
    });
    return said.includes(null) ? all : `${before}${gap}\\text{ ${said.join(' ')} }`;
  });
}
