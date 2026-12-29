// What a pasted link leads to, fetched by the server: only from public places, and only as bytes that can't run here.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { pauses } from '../server/archives.js';
import { doiIn, fileBehind, linkRoutes, pdfNamedIn, publicAddress } from '../server/linkSource.js';

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
afterEach(() => (globalThis.fetch = realFetch));

const ask = (body) => linkRoutes['POST /api/fetch-link']({ body });
/** Answers by address, and keeps what was asked for */
function web(pages) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), init });
    const page = pages[String(url)] ?? Object.entries(pages).find(([start]) => start.endsWith('*') && String(url).startsWith(start.slice(0, -1)))?.[1];
    return (typeof page === 'function' ? page() : page) ?? new Response('', { status: 404 });
  };
  return asked;
}
const html = (text, headers) => () => new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const pdf = (headers) => () => new Response('%PDF-1.7 words', { headers: { 'content-type': 'application/pdf', ...headers } });
const to = (location) => () => new Response('', { status: 302, headers: { location } });

test('only public web sites are asked', async () => {
  for (const link of ['http://localhost/x', 'http://127.0.0.1/x', 'http://2130706433/', 'http://0x7f.1/', 'http://169.254.169.254/latest', 'http://[::1]/x', 'https://printer.local/x', 'https://db.internal/x', 'https://intranet/x', 'https://a.org:8443/x', 'https://me:pw@a.org/x', 'file:///etc/passwd', 'ftp://a.org/x', 'javascript:alert(1)', 'nonsense']) {
    const asked = web({});
    assert.equal((await ask({ url: link })).status, 400, link);
    assert.equal(asked.length, 0, link);
  }
  assert.equal(publicAddress('https://a.org/x#part').href, 'https://a.org/x');
});

test('a public page can’t lead to a private place, and circles end', async () => {
  const asked = web({ 'https://a.org/x': to('http://169.254.169.254/latest'), 'https://a.org/loop': to('/loop') });
  assert.equal((await ask({ url: 'https://a.org/x' })).status, 400);
  assert.equal(asked.length, 1);
  assert.equal((await ask({ url: 'https://a.org/loop' })).status, 502);
  assert.ok(asked.length < 15);
  assert.ok(asked.every(({ init }) => init.redirect === 'manual' && !init.headers.Cookie && !init.headers.Authorization));
});

test('a file is handed on as bytes that no browser shows as a page', async () => {
  web({ 'https://a.org/s': to('https://b.org/files/My%20Paper.pdf'), 'https://b.org/files/My%20Paper.pdf': pdf() });
  const response = await ask({ url: 'https://a.org/s' });
  assert.equal(await response.text(), '%PDF-1.7 words');
  const { headers } = response;
  assert.deepEqual(['x-link-kind', 'x-link-name', 'x-link-url', 'content-type', 'x-content-type-options'].map((h) => headers.get(h)), ['pdf', 'My%20Paper.pdf', 'https://b.org/files/My%20Paper.pdf', 'application/octet-stream', 'nosniff']);
  assert.match(headers.get('content-security-policy'), /default-src 'none'; sandbox/);
});

test('the kind is told by what is in a file, also when the site calls it something else', async () => {
  const octets = { 'content-type': 'application/octet-stream' };
  web({
    'https://a.org/get?id=1': pdf(octets),
    'https://a.org/page': () => new Response('<!DOCTYPE html><html><p>x', { headers: octets }),
    'https://a.org/draft.docx': () => new Response('PK\u0003\u0004', { headers: octets }),
    'https://a.org/a.txt': () => new Response('Words', { headers: { 'content-type': 'text/plain' } }),
    'https://a.org/a.zip': () => new Response('PK\u0003\u0004', { headers: { 'content-type': 'application/zip' } }),
  });
  const kindOf = async (url) => (await ask({ url })).headers.get('x-link-kind');
  assert.deepEqual(await Promise.all(['get?id=1', 'page', 'draft.docx', 'a.txt'].map((p) => kindOf(`https://a.org/${p}`))), ['pdf', 'page', 'word', 'text']);
  assert.equal((await ask({ url: 'https://a.org/a.zip' })).status, 415);
});

test('a page about a paper gives its PDF, and itself when there is none to be had', async () => {
  const page = html('<meta content="/p.pdf?a=1&amp;b=2" name="citation_pdf_url"><p>Abstract</p>');
  web({ 'https://a.org/paper': page, 'https://a.org/p.pdf?a=1&b=2': pdf() });
  assert.equal((await ask({ url: 'https://a.org/paper' })).headers.get('x-link-kind'), 'pdf');
  web({ 'https://a.org/paper': page, 'https://a.org/p.pdf?a=1&b=2': html('Sign in') });
  assert.equal((await ask({ url: 'https://a.org/paper' })).headers.get('x-link-kind'), 'page');
  assert.equal(pdfNamedIn('<meta name="citation_pdf_url" content="http://127.0.0.1/x">', new URL('https://a.org/')), null);
});

test('where a publisher refuses, a free copy of the same paper is named, and else what to do', async () => {
  const refuse = () => new Response('Just a moment...', { status: 403, headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' } });
  const record = { source: 'MED', id: '1', doi: '10.1234/drops', title: 'All about drops of oil.', authorString: 'Lee K.', pubYear: '2020', pmcid: 'PMC7', isOpenAccess: 'Y' };
  const europe = () => new Response(JSON.stringify({ resultList: { result: [record] } }));
  web({ 'https://a.org/doi/full/10.1234/drops': refuse, 'https://www.ebi.ac.uk/*': europe, 'https://export.arxiv.org/*': () => new Response('<feed></feed>'), 'https://pmc-oa-opendata.s3.amazonaws.com/*': () => new Response('<Key>PMC7.1/PMC7.1.pdf</Key>') });
  const response = await ask({ url: 'https://a.org/doi/full/10.1234/drops' });
  assert.equal(response.headers.get('x-link-kind'), 'open');
  assert.equal((await response.json()).open, 'PMC7');
  web({ 'https://a.org/essay': refuse });
  const refused = await ask({ url: 'https://a.org/essay' });
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /^a\.org does not let apps fetch this\. .*save the page as a PDF/);
});

test('the DOI of a paper is found in the addresses of journals', async () => {
  const doi = (link) => doiIn(new URL(link));
  assert.equal(await doi('https://pubs.acs.org/doi/pdf/10.1021/jp071097f?download=true'), '10.1021/jp071097f');
  assert.equal(await doi('https://a.org/doi/10.1234/Drops.5/full'), '10.1234/drops.5');
  assert.equal(await doi('https://www.nature.com/articles/s41586-021-03819-2.pdf'), '10.1038/s41586-021-03819-2');
  assert.equal(await doi('https://elifesciences.org/articles/50265'), '10.7554/elife.50265');
  web({ 'https://api.crossref.org/*': () => new Response(JSON.stringify({ message: { items: [{ DOI: '10.1016/X' }] } })) });
  assert.equal(await doi('https://www.sciencedirect.com/science/article/pii/0304415775900167'), '10.1016/x');
  assert.equal(await doi('https://a.org/essay'), null);
});

test('pages that show a file lead to the file', () => {
  const behind = (link) => fileBehind(new URL(link)).href;
  assert.equal(behind('https://github.com/a/b/blob/main/p.pdf'), 'https://github.com/a/b/raw/main/p.pdf');
  assert.equal(behind('https://drive.google.com/file/d/abc_1/view?usp=sharing'), 'https://drive.google.com/uc?export=download&id=abc_1');
  assert.equal(behind('https://www.dropbox.com/s/x/p.pdf?dl=0'), 'https://www.dropbox.com/s/x/p.pdf?dl=1');
  assert.equal(behind('https://a.org/p.pdf'), 'https://a.org/p.pdf');
});

test('what is too large, missing, or no picture is refused', async () => {
  web({ 'https://a.org/big': html('x', { 'content-length': String(13 * 1024 * 1024) }), 'https://a.org/long': () => new Response(new Uint8Array(13 * 1024 * 1024), { headers: { 'content-type': 'text/html' } }), 'https://a.org/p.png': () => new Response('png', { headers: { 'content-type': 'image/png' } }), 'https://a.org/p.html': html('x') });
  const status = async (body) => (await ask(body)).status;
  assert.equal(await status({ url: 'https://a.org/big' }), 413);
  assert.equal(await status({ url: 'https://a.org/long' }), 413);
  assert.equal(await status({ url: 'https://a.org/none' }), 404);
  assert.equal(await status({ url: 'https://a.org/p.png', as: 'image' }), 200);
  assert.equal(await status({ url: 'https://a.org/p.html', as: 'image' }), 404);
});
