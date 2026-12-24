// A PDF, a Word file or an arXiv link becomes a paper in the library that can be listened to.

import assert from 'node:assert/strict';
import path from 'node:path';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';

const WORD_FILE = path.join(import.meta.dirname, 'files/sample.docx');

async function openAddSheet(page) {
  await page.getByRole('button', { name: /^add/i }).first().click();
  await page.waitForSelector('#paper-file-input', { state: 'attached' });
}

/** The paper opens by itself, can be played, and is in the library after a reload */
async function assertListens(reader, page, ...texts) {
  await page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });
  if (!page.url().endsWith('/read')) await page.getByRole('button', { name: /^(listen|resume)/i }).first().click();
  await page.waitForFunction(() => window.testSaid.length > 3);
  const shown = await page.locator('.rd-page').innerText();
  for (const text of texts) assert(shown.includes(text), `not on the page: ${text}`);
  const { papers } = await until(async () => {
    const library = await reader.api('papers');
    return library.papers.length === 1 && library;
  }, 'the paper is in the library');
  await page.reload();
  await page.getByText(papers[0].title).first().waitFor();
  return papers[0];
}

browserTests('Adding a paper', () => {
  for (const desktop of [false, true]) {
    browserTest(`from a PDF, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const page = await (await reader.device({ desktop })).visit();
      await openAddSheet(page);
      await page.setInputFiles('#paper-file-input', { name: 'tiny.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
      const paper = await assertListens(reader, page, 'first paragraph of this paper', 'A red box', 'last paragraph');
      assert.equal(paper.title, 'A tiny made-up paper');
    });
  }

  browserTest('from a Word file', async (reader) => {
    const page = await (await reader.device({ desktop: true })).visit();
    await openAddSheet(page);
    await page.setInputFiles('#paper-file-input', WORD_FILE);
    const paper = await assertListens(reader, page, 'in two dimensions', 'A lipid patch');
    assert.equal(paper.title, 'Diffusion in crowded bilayers');
    assert(paper.segments.some((s) => s.type === 'equation'), 'its equations are gone');
  });

  browserTest('from an arXiv link', async (reader) => {
    reader.services.outside = madeUpArxiv(await makePdf());
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', 'not a link');
    await page.getByRole('button', { name: 'Add from arXiv' }).click();
    await page.waitForSelector('#arxiv-problem');
    await page.fill('#arxiv-url-input', 'https://arxiv.org/abs/2501.10000');
    await page.getByRole('button', { name: 'Add from arXiv' }).click();
    await assertListens(reader, page, 'first paragraph of this paper');
  });
});
