// Chemical structures by name, from ChEBI and PubChem. A language model's memory of a structure can't be trusted,
// so it only gives the name, and what is drawn is what one of these databases has under exactly that name.

const LOOKUP_MS = 6_000;
/** ChEBI can take its time to draw a large molecule */
const DRAWING_MS = 20_000;
const MAX_DRAWING = 2 * 1024 * 1024;
const REF = /^(CHEBI|CID):([1-9]\d{0,11})$/;

const CHEBI = 'https://www.ebi.ac.uk/chebi/backend/api/public';
const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound';

async function ask(url, ms) {
  const response = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'SmartPaperReader/1.0' } });
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 404) return null;
  throw new Error(`${new URL(url).hostname} answered ${response.status}`);
}

/** Names are the same when only capitals, spaces or the kind of dash and quote differ */
const plainName = (name) =>
  String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐‑‒–−]/g, '-')
    .replace(/[′’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** The entries of a ChEBI search that have the name, those that go by it before those that list it as another name */
export function chebiMatches(data, name) {
  const wanted = plainName(name);
  const docs = (data?.response?.docs ?? []).filter((d) => REF.test(d.obo_id ?? ''));
  const byLabel = docs.filter((d) => plainName(d.label) === wanted);
  const bySynonym = docs.filter((d) => !byLabel.includes(d) && [d.synonym ?? []].flat().some((s) => plainName(s) === wanted));
  return [...byLabel, ...bySynonym].map((d) => ({ ref: d.obo_id, name: d.label }));
}

async function searchChebi(name) {
  const query = new URLSearchParams({ q: name, ontology: 'chebi', exact: 'true', queryFields: 'label,synonym', fieldList: 'obo_id,label,synonym', rows: '10' });
  const response = await ask(`https://www.ebi.ac.uk/ols4/api/search?${query}`, LOOKUP_MS);
  return response ? chebiMatches(await response.json(), name) : [];
}

async function searchPubChem(name) {
  const response = await ask(`${PUBCHEM}/name/${encodeURIComponent(name)}/property/Title/JSON`, LOOKUP_MS);
  const found = response ? ((await response.json())?.PropertyTable?.Properties ?? []) : [];
  return found.slice(0, 1).map((p) => ({ ref: `CID:${p.CID}`, name: p.Title || name })).filter((p) => REF.test(p.ref));
}

/**
 * The drawing of an entry, as `{ type, bytes }`. Null when the database has the entry but no structure for it, as
 * for a class of compounds.
 */
export async function fetchDrawing(ref) {
  const [, database, id] = REF.exec(ref) ?? [];
  if (!id) return null;
  const url = database === 'CHEBI' ? `${CHEBI}/compound/${id}/structure/?width=640&height=440` : `${PUBCHEM}/cid/${id}/PNG?image_size=640x440`;
  const response = await ask(url, DRAWING_MS);
  if (!response) return null;
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim();
  if (type !== 'image/svg+xml' && type !== 'image/png') throw new Error(`${new URL(url).hostname} sent ${type || 'something'} for a drawing`);
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_DRAWING) throw new Error('A drawing came empty or too large');
  return { type, bytes };
}

/**
 * Drawings, each fetched once and then kept. `kept` is a KV namespace; without one every drawing is fetched anew.
 */
export function createDrawings(kept) {
  const at = (ref) => `structure/v1/${ref}`;
  return {
    async get(ref) {
      const { value, metadata } = (await kept?.getWithMetadata(at(ref), 'arrayBuffer')) ?? {};
      if (value && metadata?.type) return { type: metadata.type, bytes: value };
      // Their gateways fail for seconds at a time
      const drawing = await fetchDrawing(ref).catch(() => fetchDrawing(ref));
      if (drawing) await kept?.put(at(ref), drawing.bytes, { metadata: { type: drawing.type } }).catch(() => {});
      return drawing;
    },
  };
}

/** Longer than this, an answer doesn't wait for the drawing. The page asks for it by itself. */
const WAIT_MS = 5_000;
const LATE = Symbol('late');

/**
 * The entry for the first of these names that has a structure: `{ ref, name }`, or null when there is none.
 * Throws when a database that might have it could not be asked.
 */
export async function findStructure(names, drawings) {
  let failure;
  for (const search of [searchChebi, searchPubChem]) {
    for (const name of names) {
      const matches = await search(name).catch((err) => {
        failure = err;
        return [];
      });
      for (const match of matches) {
        let timer;
        const late = new Promise((resolve) => (timer = setTimeout(resolve, WAIT_MS, LATE)));
        // One that can't be fetched now is there all the same, and the page tries again
        const drawing = await Promise.race([drawings.get(match.ref).catch(() => LATE), late]);
        clearTimeout(timer);
        if (drawing) return match;
      }
    }
  }
  if (failure) throw failure;
  return null;
}
