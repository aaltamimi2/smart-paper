// arXiv with made-up papers, as `services.outside`.

const LISTED = 12;
const DAY_MS = 86_400_000;

const idOf = (i) => `2501.${String(10000 + i)}`;
const titleOf = (i) => `Molecular simulation study number ${i + 1}`;

/** The papers of the archive, in no particular order */
export const archiveTitles = Array.from({ length: LISTED }, (_, i) => titleOf(i));

function feed() {
  const published = new Date(Date.now() - 3 * DAY_MS).toISOString();
  const entries = archiveTitles.map(
    (title, i) =>
      `<entry><id>http://arxiv.org/abs/${idOf(i)}v1</id><published>${published}</published><title>${title}</title>` +
      `<summary>We study molecular simulation of lipid membranes with method ${i + 1}, and the error falls with more trajectories.</summary>` +
      `<author><name>A. Author</name></author></entry>`
  );
  return `<feed>${entries.join('')}</feed>`;
}

/** @param {Buffer} pdf what every paper of the archive downloads as */
export function madeUpArxiv(pdf) {
  return (url) => {
    if (url.startsWith('https://export.arxiv.org/api/query')) return new Response(feed());
    if (/^https:\/\/(export\.)?arxiv\.org\/pdf\//.test(url)) {
      return new Response(pdf, { headers: { 'content-type': 'application/pdf' } });
    }
    return undefined;
  };
}
