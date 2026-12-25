// A PDF, a Word file or an arXiv link becomes a paper in the library that can be listened to.

import assert from 'node:assert/strict';
import path from 'node:path';
import { browserTest, browserTests, makePdf, makePdfWithoutFonts, makeTextPdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
import { longPaper } from './support/paper.js';

const WORD_FILE = path.join(import.meta.dirname, 'files/sample.docx');

async function openAddSheet(page) {
  await page.getByRole('button', { name: /^add/i }).first().click();
  await page.waitForSelector('#paper-file-input', { state: 'attached' });
}

/** arXiv, and how often a PDF was downloaded from it */
function countedArxiv(pdf) {
  const arxiv = madeUpArxiv(pdf);
  const asked = { pdf: 0 };
  const outside = (url) => {
    if (url.includes('/pdf/')) asked.pdf++;
    return arxiv(url);
  };
  return { asked, outside };
}

/** Six pages: a cover without words, two of text, one whose drawing can't be seen, one with a drawing, and text */
function makePaged() {
  const text = (n) => `Paragraph ${n} is about honey that settles slowly in cold water, and it goes on for a little while so that it is one.`;
  const drawing = (color) => `<svg width="300" height="150"><rect width="200" height="90" fill="${color}" /></svg>`;
  const nextPage = '<i style="display: block; break-before: page"></i>';
  return makeTextPdf(`${drawing('red')}${nextPage}How honey settles`, [
    '# 1 Introduction', text(1), text(2),
    nextPage + text(3), text(4),
    nextPage + text(5), drawing('white'), 'Figure 1: A white box.', text(6),
    nextPage + text(7), drawing('red'), 'Figure 2: A red box.', text(8),
    nextPage + text(9), text(10),
  ]);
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
  return (await reader.api(`papers?ids=${papers[0].id}`)).papers[0];
}

browserTests('Adding a paper', () => {
  for (const desktop of [false, true]) {
    browserTest(`from a PDF, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const page = await (await reader.device({ desktop })).visit();
      await openAddSheet(page);
      await page.setInputFiles('#paper-file-input', { name: 'tiny.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
      const paper = await assertListens(reader, page, 'first paragraph of this paper', 'A red box', 'last paragraph');
      assert.equal(paper.title, 'A tiny made-up paper');
      assert.equal(paper.sourceRef, 'a-tiny-made-up-paper.pdf', 'the library calls the file what the paper is called');
      await page.goto(`${new URL(page.url()).origin}/#/paper/${paper.id}`);
      const about = page.locator('.paper-hero-text');
      await about.getByRole('heading', { name: paper.title }).waitFor();
      assert.equal(await about.locator('p').first().textContent(), 'PDF');
      assert.ok(!(await page.locator('body').innerText()).includes('tiny.pdf'), 'the name of the dropped file is shown nowhere');
    });
  }

  browserTest('from a PDF without its fonts, whose table still shows its numbers', async (reader) => {
    const page = await (await reader.device({ desktop: true })).visit();
    await openAddSheet(page);
    await page.setInputFiles('#paper-file-input', { name: 'fontless.pdf', mimeType: 'application/pdf', buffer: makePdfWithoutFonts() });
    const paper = await assertListens(reader, page, 'Times for the drops');
    const { assetKey } = paper.segments.find((s) => s.type === 'table');
    const { assets } = await reader.api(`papers/${paper.id}/assets`);
    const { dataUrl } = assets[assetKey];
    // Dark points in the row of "One 11.7 22.5 113.8", between the second rule and the last
    const ink = await page.evaluate(async (src) => {
      const picture = new Image();
      picture.src = src;
      await picture.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
      const pen = canvas.getContext('2d');
      pen.drawImage(picture, 0, 0);
      const { data } = pen.getImageData(0, Math.round(picture.height * 0.36), picture.width, Math.round(picture.height * 0.5));
      return data.filter((value, i) => i % 4 === 0 && value < 100).length;
    }, dataUrl);
    assert(ink > 200, `the letters are missing from the picture (${ink} dark points)`);
  });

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

  browserTest('from arXiv, with pictures of only the pages that something shows', async (reader) => {
    const { asked, outside } = countedArxiv(await makePaged());
    reader.services.outside = outside;
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', 'https://arxiv.org/abs/2501.10000');
    await page.getByRole('button', { name: 'Add from arXiv' }).click();
    const paper = await assertListens(reader, page, 'Paragraph 1 ');
    // Behind the cover the text begins on page 2, and the drawing on page 4 is white on white
    assert.deepEqual(paper.segments.filter((s) => s.type === 'figure').map((s) => [s.pageNumber, s.assetKey]), [[4, 'page_4'], [5, 'figure_2']]);
    const kept = await until(async () => {
      const keys = Object.keys((await reader.api(`papers/${paper.id}/assets`)).assets).sort();
      return keys.length > 3 && keys;
    }, 'its pictures are in the library');
    assert.deepEqual(kept, ['figure_2', 'page_1', 'page_2', 'page_4']);
    // An open page of an older version of the app asks for every page that is named
    assert.deepEqual([...new Set(paper.segments.flatMap((s) => s.pageAssetKey ?? []))].sort(), ['page_2', 'page_4']);

    const downloads = asked.pdf;
    await page.goto(`${new URL(page.url()).origin}/#/paper/${paper.id}/read`);
    await page.waitForFunction(() => [...document.querySelectorAll('.rd-page img')].filter((img) => img.naturalWidth > 0).length === 2);
    await page.waitForTimeout(1000);
    assert.equal(asked.pdf, downloads, 'opening it again downloads nothing');
  });

  browserTest('before only the shown pages were kept: its pictures are got again once, and only if one is shown', async (reader) => {
    const { asked, outside } = countedArxiv(await makePaged());
    reader.services.outside = outside;
    // As older versions read it: every passage names its page, and the figure on page 5 was not found on it
    const older = (id) => {
      const pages = [2, 3, 5, 6];
      const segments = longPaper(id).segments.slice(0, 4).map((s, i) => ({ ...s, pageNumber: pages[i], pageAssetKey: `page_${pages[i]}` }));
      Object.assign(segments[2], { type: 'figure', figureLabel: 'Figure 2', figureCaption: 'Figure 2: A red box.', displayText: 'Figure 2: A red box.', assetKey: 'page_5' });
      const { chapters, ...rest } = longPaper(id);
      return { ...rest, segments, chapters: [{ ...chapters[0], startSegmentIndex: 0, endSegmentIndex: 3 }], sourceType: 'arxiv', sourceRef: '2501.10003v1', pageCount: 6 };
    };
    const paper = await reader.addPaper(older);
    const keys = async () => Object.keys((await reader.api(`papers/${paper}/assets`)).assets).sort();
    const device = await reader.device();
    const { page } = await device.open(paper);
    await until(async () => (await keys()).length > 3, 'the pictures are back');
    // A new import finds the figure on page 5 and needs that page only for the older copy
    assert.deepEqual(await keys(), ['page_1', 'page_2', 'page_4', 'page_5']);
    assert.equal(asked.pdf, 1);
    await page.close();

    const { page: later } = await device.open(paper);
    await later.waitForFunction(() => document.querySelector('.rd-page img')?.naturalWidth > 0);
    await later.waitForTimeout(1000);
    assert.equal(asked.pdf, 1, 'the pages that nothing shows are not missed');
  });

  browserTest('from several arXiv numbers in the search, one of which does not exist', async (reader) => {
    const arxiv = madeUpArxiv(await makePdf());
    reader.services.outside = (url) => (/2501\.99999/.test(url) ? new Response('', { status: 404 }) : arxiv(url));
    const page = await (await reader.device()).visit();
    await page.getByRole('button', { name: /^Search or paste/ }).click();
    await page.fill('.search-field input', '2501.10000, 2501.99999 https://arxiv.org/abs/2501.10002');
    await page.getByRole('button', { name: 'Add 3 papers' }).click();
    await page.getByText('Adding paper 1 of 3').waitFor();
    await page.getByText('2 papers added').waitFor({ timeout: 60_000 });
    assert.match(await page.locator('.notice-error').innerText(), /^2501\.99999 could not be added/);
    const { papers } = await reader.api('papers');
    assert.deepEqual(papers.map((p) => p.sourceRef.slice(0, 10)).sort(), ['2501.10000', '2501.10002']);
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    await page.waitForFunction(() => location.hash === '#/library/want');
  });

  browserTest('from a journal, whose link says what to do instead', async (reader) => {
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', 'https://www.nature.com/articles/s41586-021-03819-2');
    await page.getByRole('button', { name: 'Add from arXiv' }).click();
    assert.match(await page.locator('#arxiv-problem').innerText(), /save the paper’s PDF/);
  });

  browserTest('a dropped file of another kind is refused with words', async (reader) => {
    const page = await (await reader.device({ desktop: true })).visit('library');
    await page.getByText('No papers yet').waitFor();
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['x'], 'photo.png', { type: 'image/png' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    });
    await page.getByText('Smart Paper takes PDF and Word files').waitFor();
  });

  browserTest('whose figure opens whole on a phone, larger after a tap', async (reader) => {
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.setInputFiles('#paper-file-input', { name: 'tiny.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
    await page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });
    if (!page.url().endsWith('/read')) await page.getByRole('button', { name: /^(listen|resume)/i }).first().click();
    await page.locator('.rd-page img').first().tap();
    const opened = page.locator('.rd-zoom img');
    const whole = await opened.boundingBox();
    assert(whole.x >= 0 && whole.x + whole.width <= page.viewportSize().width, `it goes from ${whole.x} to ${whole.x + whole.width}`);
    await opened.tap();
    assert((await opened.boundingBox()).width > whole.width * 1.5, 'it did not grow');
    await opened.tap();
    assert.equal((await opened.boundingBox()).width, whole.width);
  });
});
