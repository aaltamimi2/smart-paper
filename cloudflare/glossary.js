/** Writes words the way they are said, as the paper's own list has them. */
export function applyPronunciationGlossary(text, glossary) {
  let out = String(text || '');
  if (!Array.isArray(glossary) || glossary.length === 0) return out;
  for (const item of glossary) {
    const term = String(item?.term || '').trim();
    const spoken = String(item?.spoken || '').trim();
    if (!term || !spoken || term.toLowerCase() === spoken.toLowerCase()) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'g'), spoken);
  }
  return out;
}
