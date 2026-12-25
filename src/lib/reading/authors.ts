/* Names of people, told apart from everything else that stands around them on a title page. */

const PARTICLE = "de|del|della|van|von|den|der|la|le|di|da|dos|du|el|al|bin|ibn|ten|ter|y";
export const NAME = new RegExp(`^(?:(?:${PARTICLE}|d['’])\\s*)?\\p{Lu}[\\p{L}\\p{M}.’'\`‑-]*(?:\\s+(?:${PARTICLE}|\\(?\\p{Lu}[\\p{L}\\p{M}.’'\`‑-]*\\)?)){0,5}$`, 'u');
/** "Jr." and "III" belong to the name before them */
const SUFFIX = /^(?:jr|sr|i{2,3}|iv)\.?$/i;
/** Degrees and memberships that stand after a name */
const TITLE = /^(?:(?:(?:graduate |undergraduate )?student |senior |life |associate )*(?:member|fellow)|ieee|acm|aiaa|osa|ph\.?\s?d\.?|m\.?d\.?|m\.?sc\.?|b\.?sc\.?|dphil|mph|rn|facs|frcp)$/i;

const INSTITUTION = /\b(?:cent(?:er|re)s?|hospital|healthcare|academy|group|team|labs?|laborator(?:y|ies)|institut\w*|universi\p{L}*|department|school|college|facult\p{L}*|research|robotics|technolog(?:y|ies)|sciences?|inc|ltd|llc|gmbh|corporation|foundation|collaboration)\b/iu;

const isInstitution = (text: string): boolean => INSTITUTION.test(text);
const isName = (text: string): boolean => NAME.test(text) && /\s/.test(text) && !SUFFIX.test(text) && !TITLE.test(text) && !isInstitution(text);

/** Entries that are meant to be names, without memberships and institutions, however unusual the names are */
export const tidyNames = (names: string[]): string[] =>
  names.map((n) => n.trim().replace(/^(?:and|&)(?:\s+|$)|\s+(?:and|&)$/g, '')).filter((n) => n && !TITLE.test(n) && !isInstitution(n));

/** The names in "Ada Example, Bo Sample Jr., Member, IEEE, and Cy de Test", and what is left over */
export function readNames(text: string): { names: string[]; others: string[] } {
  const names: string[] = [];
  const others: string[] = [];
  const parts = text
    // Science and others print what each author did: "[designed the study]"
    .replace(/\[[^\][]*(?:\]|$)/g, ' ')
    .replace(/[∗†‡*§¶‖⊥#⧪]/g, ' ')
    .replace(/(\p{Ll})- (?=\p{Lu})/gu, '$1-')
    .split(/\s*[,;]\s*|(?:^|\s+)(?:and|&)(?=\s|$)/)
    .map((p) => p.replace(/\s+/g, ' ').replace(/^\s*(?:and|&)\s/, '').trim());
  for (const part of parts) {
    if (!part || TITLE.test(part)) continue;
    if (SUFFIX.test(part) && names.length) names[names.length - 1] += ` ${part}`;
    else if (isName(part)) names.push(part);
    else others.push(part);
  }
  return { names, others };
}

const letters = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\d]/gu, '');

/**
 * Title and authors as arXiv lists them, which the authors typed in themselves. A title with formulas
 * stays as the paper has it. `opening` is the text of the first pages, to be sure that it is the same paper.
 */
export function withListing<T extends { title: string; authors: string }>(doc: T, listing: { title: string; authors: string[] }, opening: string): T {
  const text = letters(opening);
  const isSame = listing.authors.some((name) => {
    const surname = letters(name.split(/\s+/).filter((w) => !SUFFIX.test(w)).pop() ?? '');
    return surname.length > 1 && text.includes(surname);
  });
  if (!isSame) return doc;
  const title = listing.title.replace(/---/g, '—').replace(/--/g, '–').replace(/``|''/g, '"');
  const words = title.replace(/\$[^$]*\$/g, ' ').toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  const own = letters(doc.title);
  const isOwnRight = doc.title.length < title.length * 1.4 && words.filter((w) => own.includes(letters(w))).length >= words.length * 0.7;
  return { ...doc, authors: listing.authors.join(', '), title: title && !(isOwnRight && /[$\\]/.test(title)) ? title : doc.title };
}
