/** A script in every notes folder that downloads the papers' PDFs beside the notes, for agents. */
export const FETCH_FILE = 'fetch-pdfs.mjs';

export const FETCH_SCRIPT = `// Downloads the PDFs of this folder's papers into pdfs/, which git ignores. Needs Node 18 or later.
// Open-access papers come from arXiv and PubMed Central. Papers uploaded by hand come from the reader's
// library, and need the library link, or the code in it, in the environment variable SMART_PAPER_KEY.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = path.dirname(fileURLToPath(import.meta.url));
const { papers, site } = JSON.parse(fs.readFileSync(path.join(folder, 'index.json'), 'utf8'));
const given = (process.env.SMART_PAPER_KEY ?? '').trim();
const key = given.match(/[?&]preview=([^&#]+)/)?.[1] ?? given;

async function addressOf(paper) {
  const { url, pmcid, from } = paper.pdf;
  if (url) return url;
  if (pmcid) {
    const bucket = 'https://pmc-oa-opendata.s3.amazonaws.com';
    const listing = await (await fetch(\`\${bucket}/?list-type=2&prefix=\${pmcid}.\`)).text();
    const file = listing.match(new RegExp(\`<Key>(\${pmcid}\\\\.(\\\\d+)/\${pmcid}\\\\.\\\\2\\\\.pdf)</Key>\`))?.[1];
    if (!file) throw new Error('PubMed Central has no PDF of it');
    return \`\${bucket}/\${file}\`;
  }
  if (from !== 'app' || !site) throw new Error('no address for it');
  if (!key) throw new Error('uploaded by hand, set SMART_PAPER_KEY to get it');
  return \`\${site}/preview-api/\${encodeURIComponent(key)}/papers/\${encodeURIComponent(paper.id)}/original\`;
}

fs.mkdirSync(path.join(folder, 'pdfs'), { recursive: true });
let missing = 0;
for (const paper of papers) {
  if (!paper.pdf) {
    console.log(\`not kept  \${paper.title}\`);
    continue;
  }
  const target = path.join(folder, 'pdfs', path.basename(paper.pdf.file));
  if (fs.existsSync(target)) continue;
  try {
    const response = await fetch(await addressOf(paper), { headers: { 'User-Agent': 'smart-paper-notes' } });
    if (!response.ok) throw new Error(\`the server answered \${response.status}\`);
    const pdf = Buffer.from(await response.arrayBuffer());
    if (!pdf.subarray(0, 1024).includes('%PDF-')) throw new Error('the answer was not a PDF');
    fs.writeFileSync(target, pdf);
    console.log(\`saved     \${path.relative(folder, target)}\`);
  } catch (err) {
    missing += 1;
    console.log(\`missing   \${paper.title}: \${err.message}\`);
  }
}
if (missing) process.exitCode = 1;
`;
