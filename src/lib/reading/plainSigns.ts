/** Signs that look the same or mean the same, and the one that the rest of the rules know */
const SAME: Record<string, string> = {
  '⩽': '≤', '≦': '≤', '⩾': '≥', '≧': '≥', '⪅': '≲', '⪆': '≳', '∕': '/', '⁄': '/', '∶': ':', '─': '-', '‑': '-', '‐': '-', '〈': '⟨', '〉': '⟩', '\u2329': '⟨', '\u232a': '⟩', 'º': '°', 'ʹ': '′', '≅': '≈', '≃': '≈', '∣': '|', 'Г': 'Γ', '∆': 'Δ', 'µ': 'μ', 'ℓ': 'l',
};
const SAME_SIGNS = new RegExp(`[${Object.keys(SAME).join('')}]`, 'g');

/** Letters of formulas typed as signs of their own, "𝑢" and "𝛼": names stay together, "𝑑𝐻𝑑𝑍" is four letters */
function plainLetters(run: string): string {
  const plain = run.normalize('NFKC');
  return (plain.match(/[A-Z]{2,}|[a-z]{3,}|\d+|[^\d]/g) ?? [plain]).join(' ');
}

/** The first step for typed text and formulas: one spelling for each sign. */
export function plainSigns(text: string): string {
  return text
    .replace(/[\ufe00-\ufe0f\u20d3\u00ad]/g, '')
    .replace(/\u0338\s*=/g, '≠')
    .replace(/o[\u0337\u0338](?=\p{Ll})/gu, 'ø')
    .replace(/[\u{1d400}-\u{1d7ff}ℎℬℰℱℋℐℒℳℛ]+/gu, plainLetters)
    .replace(SAME_SIGNS, (c) => SAME[c])
    .replace(/(\d\s?)˚/g, '$1°')
    // "from ‒4.5 to ‒11", but "command‒line"
    .replace(/(^|[\s([])‒(?=\d)/g, '$1−')
    .replace(/‒/g, '-');
}
