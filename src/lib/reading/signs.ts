import { plainSigns } from './plainSigns.ts';
import { texToSpeech } from './texToSpeech.ts';

const FRACTIONS: Record<string, string> = { '½': 'one half', '⅓': 'one third', '⅔': 'two thirds', '¼': 'one quarter', '¾': 'three quarters' };
const ACCENTS: Record<string, string> = { '¯': 'bar', '̄': 'bar', '̅': 'bar', 'ˆ': 'hat', '̂': 'hat', '˜': 'tilde', '̃': 'tilde', '˙': 'dot', '̇': 'dot', '⃗': 'vec', 'ˇ': 'check' };
const ACCENT = '[¯ˆ˜˙ˇ\\u0302-\\u0305\\u0307\\u20d7]';

/** Signs and accents of typed text that need words, before the rules for prose take the rest away. */
export function saySigns(text: string): string {
  return plainSigns(text)
    // "⟨x⟩" is an average; a power or an index behind it keeps it a formula
    .replace(/⟨([^⟨⟩|,]{1,60})⟩(?!\s?\$?\s?(?:\{\})?[_^])/g, (all: string, inside: string) => ((inside.match(/\$/g)?.length ?? 0) % 2 ? all : ` the average of ${inside.trim()} `))
    // An accent that lost its letter to the formula behind it: "¯$v_{j}$", "̂ $C$", "̃ n"
    .replace(new RegExp(`(?<!\\p{L})(${ACCENT})\\s?\\$(\\\\[a-zA-Z]+|[a-zA-Z])`, 'gu'), (_m, accent: string, letter: string) => `$\\${ACCENTS[accent]}{${letter}}`)
    .replace(new RegExp(`(?<!\\p{L})(${ACCENT})\\s?(\\p{L})(?!\\p{L})`, 'gu'), (_m, accent: string, letter: string) => `$\\${ACCENTS[accent]}{${letter}}$`)
    .replace(/(?<![\p{L}\\{])(\p{L})(?=[\u0302-\u0305\u0307\u20d7])([\u0302-\u0305\u0307\u20d7])(?!\p{L})/gu, (_m, letter: string, accent: string) => `$\\${ACCENTS[accent]}{${letter}}$`)
    .replace(/(?<![\p{L}\\{])[ẑŷŵĉĝĥĵŝẽĩũỹ](?!\p{L})/gu, (c) => `$\\${ACCENTS[c.normalize('NFD')[1]]}{${c.normalize('NFD')[0]}}$`)
    .replace(/(\d)?([½⅓⅔¼¾])/g, (_m, whole: string | undefined, part: string) => (whole ? `${whole} and ${FRACTIONS[part].replace(/^one half/, 'a half')}` : ` ${FRACTIONS[part]} `))
    // "∆G° of binding" is the standard state, "47°57′N" a place, "90 ° in" an angle
    .replace(/((?<!\p{L})[Δ∆]?\s?[GHSE])°(?!C\b)/gu, '$1 standard ')
    .replace(/(\d)\s?°\s?(\d+(?:\.\d+)?)\s?′\s?(?:(\d+(?:\.\d+)?)\s?″\s?)?(?:([NSEW])(?!\p{L}))?/gu, (_m, d: string, min: string, sec?: string, way?: string) => `${d} degrees ${min} minutes${sec ? ` ${sec} seconds` : ''}${way ? ` ${WAYS[way]}` : ''}`)
    .replace(/(\d|\$)\s?°(?!\s?[CFK](?!\p{L}))/gu, '$1 degrees')
    // "±" as "+/−", and what both copies of a gene are: "Irf7−/−"
    .replace(/(?<=[\p{L}\d])\^?([+−])\/([+−])/gu, (_m, one: string, two: string) => ` ${PLUS[one]} ${PLUS[two]}`)
    .replace(/\+\s?\/\s?[−–-](?![\p{L}\d])/gu, 'plus or minus')
    // Hyphens typed as minus signs: "5−Å windows", "the 10−diacetyl complex", "K186−D50"
    .replace(/(\d)−(?=Å)/g, '$1 ')
    .replace(/(\d)−(?=\p{Ll}{4})/gu, '$1-')
    // Bonds: "C═N"
    .replace(/(\p{L}|\s)═\s?(?=\p{L})/gu, '$1 double bond ')
    .replace(/(\p{L}|\s)≡\s?(?=[CNP](?!\p{L}))/gu, (all: string, before: string, at: number, whole: string) => (/[CNP]$/.test(whole.slice(0, at + 1)) ? `${before} triple bond ` : all));
}
const PLUS: Record<string, string> = { '+': 'plus', '−': 'minus' };
const WAYS: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };

/** The last step: signs that no rule has put into words. */
export function sayLeftSigns(text: string): string {
  return text
    .replace(/\bfor\s+∀/gi, 'for all')
    .replace(/ℝ/g, 'R')
    .replace(/ℏ/g, ' h bar ')
    .replace(/∓/g, ' minus or plus ')
    .replace(/(?<!\p{L})[nN]\.?°\s?(?=\d)/gu, 'number ')
    .replace(/\s\/\s(?=[(\d\uE000]|\p{L}(?!\p{L}))/gu, ' over ')
    .replace(/[™®©★□∎⟨⟩¯ˆ˜˙\u0300-\u036f\u20d0-\u20ff\ufffd]/g, (c, at: number, all: string) => (/[\u0300-\u036f]/.test(c) && /\p{L}/u.test(all[at - 1] ?? '') ? c : ' '))
    .replace(/(^|[\s([,;])−\s?(?=[\d\uE000])/g, '$1minus ')
    .replace(/−/g, ' minus ')
    .replace(/(?<=\p{L})⋯(?=\p{L})/gu, ' ')
    .replace(/[∑∫∏∀∃∈∉⊂⊆⊃⊇∪∩∅∞∂∇⊗⊕⊙∘≠≁≪≫≺≻⪯⋠⪰≲≳∝≡≜←↔↦⇒⇔⇌⟶⟷∧∨¬†‡∥‖⋅·]/g, (c) => ` ${SAID[c] ?? texToSpeech(c).replace(/^is (?=\p{L})/u, '')} `)
    .replace(/⊥/g, ' perpendicular ')
    .replace(/↑/g, ' up ')
    .replace(/↓/g, ' down ');
}
const SAID: Record<string, string> = {
  '∑': 'the sum', '∫': 'the integral', '∏': 'the product', '≜': 'is defined as', '≡': 'is equivalent to', '≠': 'is not equal to', '≁': 'is not similar to', '≪': 'much less than', '≫': 'much greater than', '≲': 'roughly at most', '≳': 'roughly at least', '⪯': 'precedes or equals', '⪰': 'succeeds or equals',
  '⇌': 'in equilibrium with', '⟷': 'to and from', '↔': 'to and from', '⟶': 'to', '∇': 'the gradient of', '∂': 'partial', '∥': ' ', '‖': ' ', '·': ' ', '⋅': 'times', '¬': 'not',
};
