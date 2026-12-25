import type { ProjectNotes } from './notesFolder.ts';

/** Keys and links that open something. A text with one is held back whole, since the words around it may tell more. */
const SECRETS = [
  /\b(?:sk|pk|rk)[-_](?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/,
  /\b(?:gh[opsur]_|github_pat_|glpat-|npm_|hf_|nvapi-|cfat_|cfut_|xox[a-z]-|AIza|ya29\.)[A-Za-z0-9_.-]{10,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /[?&]preview=[^\s&#]{8,}/i,
  /\/preview-api\/(?![<$])[^\s/]{16,}/i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
];

/** What only looks like a key. Fixed IDs in the files could too, so these are for texts alone. */
const LIKELY_SECRETS = [
  /\b[0-9a-f]{32,}\b/i,
  // Long, unbroken, and mixing cases with digits
  /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{28,}/,
  /\bbearer\s+(?=\S*\d)\S{12,}/i,
  /\b(?:api[ _-]?key|password|passcode|passphrase|secret|access[ _-]?token|auth[ _-]?token)\b["']?\s*(?:is|=|:)\s*["']?(?=\S*\d)\S{6,}/i,
];

/** Papers and code whose own addresses hold a long number. What follows a ? or # is still looked at. */
const PUBLIC_LINKS =
  /\bhttps?:\/\/(?:(?:proceedings|papers)\.(?:neurips|nips)\.cc|(?:www\.)?semanticscholar\.org|github\.com\/[\w.-]+\/[\w.-]+\/(?:commit|tree|blob))\/[\w./%-]*/gi;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const HELD_BACK = '[Not sent: this looked like a key or a private link]';
const NO_EMAIL = '[email address removed]';

export const hasSecret = (text: string) => SECRETS.some((s) => s.test(text));

export function cleanText(text: string): string {
  const rest = text.replace(PUBLIC_LINKS, ' ');
  if (hasSecret(text) || LIKELY_SECRETS.some((s) => s.test(rest))) return HELD_BACK;
  return text.replace(EMAIL, NO_EMAIL);
}

/** Fields the app fills itself */
const OWN = new Set(['id', 'paperId', 'kind', 'by', 'via', 'sourceType']);

function clean<T>(value: T, key = ''): T {
  if (typeof value === 'string') return (OWN.has(key) ? value : cleanText(value)) as T;
  if (Array.isArray(value)) return value.map((item) => clean(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v, k)])) as T;
  }
  return value;
}

/** The project without keys, private links and email addresses, whoever wrote or said them. */
export const withoutSecrets = (project: ProjectNotes): ProjectNotes => clean(project);

/** The last look before anything leaves: names the files that still hold a key or an address. */
export function filesWithSecrets(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([path, text]) => {
    const found = hasSecret(`${path}\n${text}`) || (text.match(EMAIL) ?? []).length > 0;
    return found ? [path] : [];
  });
}
