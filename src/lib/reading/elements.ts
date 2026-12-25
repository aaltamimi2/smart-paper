/** Chemical elements by their symbol, for ions (Ca²⁺) and isotopes (¹³C): a voice reads "Ca" as a syllable. */
export const ELEMENTS: Record<string, string> = {
  H: 'hydrogen', Li: 'lithium', B: 'boron', C: 'carbon', N: 'nitrogen', O: 'oxygen', F: 'fluorine', Na: 'sodium', Mg: 'magnesium', Al: 'aluminum',
  Si: 'silicon', P: 'phosphorus', S: 'sulfur', Cl: 'chlorine', K: 'potassium', Ca: 'calcium', Ti: 'titanium', V: 'vanadium', Cr: 'chromium',
  Mn: 'manganese', Fe: 'iron', Co: 'cobalt', Ni: 'nickel', Cu: 'copper', Zn: 'zinc', Ga: 'gallium', Se: 'selenium', Br: 'bromine', Rb: 'rubidium',
  Sr: 'strontium', Y: 'yttrium', Zr: 'zirconium', Mo: 'molybdenum', Tc: 'technetium', Ru: 'ruthenium', Rh: 'rhodium', Pd: 'palladium', Ag: 'silver',
  Cd: 'cadmium', In: 'indium', Sn: 'tin', I: 'iodine', Xe: 'xenon', Cs: 'cesium', Ba: 'barium', La: 'lanthanum', Ce: 'cerium', Nd: 'neodymium',
  Eu: 'europium', Gd: 'gadolinium', Tb: 'terbium', Lu: 'lutetium', W: 'tungsten', Re: 'rhenium', Ir: 'iridium', Pt: 'platinum', Au: 'gold',
  Hg: 'mercury', Tl: 'thallium', Pb: 'lead', Bi: 'bismuth', Th: 'thorium', U: 'uranium',
};

const HYDROGEN: Record<string, string> = { '1': 'proton', '2': 'deuterium', '3': 'tritium' };

/** The isotopes that papers name. Any other raised number before a capital is a citation mark: "isomerization.³⁴ In the protein". */
const MASSES: Record<string, string> = {
  Li: '6 7', B: '10 11', C: '11 12 13 14', N: '13 14 15', O: '15 16 17 18', F: '18 19', Na: '22 23 24', Mg: '24 25 26', Al: '26 27', Si: '28 29 30',
  P: '31 32 33', S: '32 33 34 35', Cl: '35 36 37', K: '39 40 41', Ca: '40 42 43 44 45 47 48', Ti: '44 48', Cr: '51 52 53', Mn: '52 53 54 55', Fe: '52 54 55 56 57 59',
  Co: '57 58 59 60', Ni: '56 58 60 63 64', Cu: '60 61 62 63 64 65 67', Zn: '64 65 66 67 68', Ga: '67 68 69 71', Se: '75 77 78 80 82', Br: '76 77 79 81', Rb: '82 85 87',
  Sr: '82 85 86 87 88 89 90', Y: '86 88 89 90', Zr: '89 90', Mo: '95 98 99 100', Tc: '99', Ru: '99 101 106', Rh: '103', Pd: '103 105', Ag: '107 109 111', Cd: '109 111 113',
  In: '111 113 115', Sn: '117 119', I: '123 124 125 127 129 131', Xe: '129 131 133', Cs: '133 134 137', Ba: '137 138 140', La: '138 139', Ce: '140 142', Nd: '142 143 144', Eu: '151 153',
  Gd: '155 157', Tb: '149 159 161', Lu: '175 176 177', W: '183 184', Re: '185 186 187 188', Ir: '191 192 193', Pt: '195', Au: '197 198', Hg: '199 201', Tl: '201 203 205',
  Pb: '204 206 207 208 210 212', Bi: '209 212 213', Th: '227 228 229 230 232 234', U: '233 234 235 236 238',
};

/** "¹³C" is said "carbon 13" and "¹H" "proton". Empty when it is no isotope. */
export function sayIsotope(mass: string, symbol: string): string {
  if (symbol === 'H') return HYDROGEN[mass] ?? '';
  return MASSES[symbol]?.split(' ').includes(mass) ? `${ELEMENTS[symbol]} ${mass}` : '';
}

const SYMBOL = `(?:${Object.keys(ELEMENTS).sort((a, b) => b.length - a.length).join('|')})`;
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const digits = (s: string) => [...s].map((c) => (RAISED.includes(c) ? String(RAISED.indexOf(c)) : c)).join('');

const ISOTOPE = new RegExp(`(?<![\\p{L}\\p{N}^)\\]])(?:\\$\\^\\{?(\\d{1,3})\\}?\\$|([${RAISED}]{1,3})|(?<![.,;:”])\\^(\\d{1,3}))\\s?(${SYMBOL})(?![\\p{Ll}\\d])`, 'gu');
/** "matched^13 C and^15 N": many PDFs lose the space before a raised number. After a word, only the usual isotopes are no citation marks. */
const STUCK_ISOTOPE = /(?<=\p{L}|,)\^(?:(13|15|31|19) ?([CNPF])|([12]) ?(H)(?=[,/–-]| (?:NMR|and|chemical|RF|spin)\b))(?![\p{Ll}\d])/gu;
/** "13C NMR" in a journal whose PDF lost the raised numbers */
const FLAT_ISOTOPE = /(?<![\p{L}\p{N}.])(1|13|15|19|31)(H|C|N|F|P)(?=(?:[ -]| ?\{1H\} ?)NMR\b|[-/](?:1[35][CN][- ])?labell?ed\b)/gu;
/** Only metals and the two common salts: "C+" and "N-" mean other things. */
const ION = new RegExp(`(?<![\\p{L}\\p{N}])(Li|Na|Mg|Al|Cl|K|Ca|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ag|Cd|Cs|Ba|La|Eu|Gd|Tb|Pt|Au|Hg|Pb)(?:\\$\\^\\{?([1-4]?)([+−-])\\}?\\$|\\^?([¹²³⁴]?)([⁺⁻])|\\^([1-4]?)([+−-])|([2-4])([+]))(?![\\p{L}\\p{N}])`, 'gu');

/** Isotopes and ions in the authors' sentences. */
export function sayAtoms(text: string): string {
  return text
    // ¹⁵N–Sox2 is one word, and so is ¹³C/¹⁵N-labeled
    .replace(/(?<=\d\}?\$?\s?[A-Z][a-z]?)[–−](?=\p{L}{2})/gu, '-')
    .replace(/(?<=\d\}?\$?\s?[A-Z][a-z]?)\/(?=\$?\^?\{?[\d¹²³⁴-⁹⁰]{1,3}\}?\$?\s?[A-Z][a-z]?-label)/gu, ' and ')
    .replace(ISOTOPE, (all: string, a: string | undefined, b: string | undefined, c: string | undefined, symbol: string) => {
      const said = sayIsotope(digits(a ?? b ?? c ?? ''), symbol);
      return said ? ` ${said}` : all;
    })
    .replace(STUCK_ISOTOPE, (_all: string, mass?: string, symbol?: string, one?: string, hydrogen?: string) => ` ${sayIsotope(mass ?? one ?? '', symbol ?? hydrogen ?? '')}`)
    .replace(FLAT_ISOTOPE, (all: string, mass: string, symbol: string) => sayIsotope(mass, symbol) || all)
    .replace(ION, (all: string, symbol: string, ...args: (string | undefined)[]) => {
      const [count, sign] = [args[0] ?? args[2] ?? args[4] ?? args[6] ?? '', args[1] ?? args[3] ?? args[5] ?? args[7] ?? ''];
      const minus = /[−⁻-]/.test(sign);
      if (minus !== (symbol === 'Cl')) return all;
      return minus ? 'chloride' : `${ELEMENTS[symbol]} ${count ? `${digits(count)} ` : ''}plus`;
    });
}
