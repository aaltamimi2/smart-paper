// A PDF, a Word file or a link becomes a paper in the library that can be listened to.

import assert from 'node:assert/strict';
import path from 'node:path';
import { browserTest, browserTests, makePdf, makePdfWithoutFonts, makeTextPdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
import { longPaper } from './support/paper.js';
import { Screen } from './support/screen.js';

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

/** PDF.js draws a page only when the screen does, so a paper's pictures wait while `holdDrawing` is set, until `goOnDrawing` */
async function holdsDrawing(device) {
  await device.context.addInitScript(() => {
    const draw = window.requestAnimationFrame.bind(window);
    const waiting = [];
    window.holdDrawing = false;
    window.requestAnimationFrame = (callback) => (window.holdDrawing ? waiting.push(callback) : draw(callback));
    window.goOnDrawing = () => {
      window.holdDrawing = false;
      waiting.splice(0).forEach((callback) => draw(callback));
    };
  });
  return device;
}

const pdfFile = (buffer, name = 'tiny.pdf') => ({ name, mimeType: 'application/pdf', buffer });
const opened = (page) => page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000, polling: 100 });
const idOn = (page) => page.url().match(/paper\/([^/]+)/)[1];

/** Adds a PDF whose pictures are not cut before `goOnDrawing`, and answers the id of the paper that opens meanwhile */
async function addWithoutPictures(page, file) {
  await openAddSheet(page);
  await page.evaluate(() => (window.holdDrawing = true));
  await page.setInputFiles('#paper-file-input', file);
  await opened(page);
  return idOn(page);
}

const library = async (reader) => (await reader.api('papers')).papers;

/** The library has the paper with every picture that it names, and answers it with its text */
async function whole(reader, id) {
  await until(async () => (await library(reader)).some((p) => p.id === id), 'the paper is in the library', 20_000);
  const [paper] = (await reader.api(`papers?ids=${id}`)).papers;
  const wanted = [...new Set(paper.segments.flatMap((s) => [s.assetKey, s.pageAssetKey]).filter(Boolean))];
  await until(async () => {
    const { assets } = await reader.api(`papers/${id}/assets`);
    return wanted.every((key) => assets[key]);
  }, 'the library has every picture');
  assert(wanted.length > 1, 'it has no pictures');
  return paper;
}

/** Reads a little of the paper that is open, stops, and answers the spot */
async function readOn(page, device) {
  await page.getByRole('button', { name: /^listen/i }).first().click();
  const screen = new Screen(page, device);
  await screen.ready();
  await until(async () => (await screen.spot()).passage >= 1, 'it reads on');
  await screen.pause();
  await screen.wait(300);
  return screen.spot();
}

/** The paper opens by itself, can be played, and is in the library after a reload */
async function assertListens(reader, page, ...texts) {
  await page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });
  await page.getByRole('button', { name: /^(listen|resume)/i }).first().click();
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

  browserTest('from a PDF that can be read before its pictures are cut, and is saved once with all of them', async (reader) => {
    reader.services.studio = true;
    const device = await holdsDrawing(await reader.device({ settings: { playbackRate: 4 } }));
    const page = await device.visit();
    let saves = 0;
    page.on('request', (request) => (saves += request.method() === 'POST' && new URL(request.url()).pathname === '/api/papers'));
    const id = await addWithoutPictures(page, pdfFile(await makePdf()));
    assert(await page.locator('.your-reading').evaluate((el) => el.inert), 'a shelf can be chosen that nothing would keep');
    const spot = await readOn(page, device);
    await page.getByText('Loading the picture…').waitFor();
    await page.getByRole('button', { name: 'Call the AI' }).click();
    await page.getByText('still being added').first().waitFor();
    assert.deepEqual(await library(reader), [], 'it was saved without its pictures');

    await page.evaluate(() => window.goOnDrawing());
    await page.locator('.rd-figure img').waitFor();
    await whole(reader, id);
    await reader.waitUntilSaved(id, spot);
    assert.equal(saves, 1);
    const [{ shelf, startedOn }] = await library(reader);
    assert(shelf === 'reading' && startedOn, `it is on the shelf ${shelf}, started ${startedOn}`);
    const voice = '536d3a5e000945adb7038665781a4aca';
    await until(async () => Object.keys((await reader.api(`papers/${id}/audio?voiceId=${voice}`)).audio).length > 1, 'the library has what was recorded meanwhile');
  });

  for (const desktop of [false, true]) {
    browserTest(`whose pictures arrive above the line that is read, which stays where it is, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const page = await (await holdsDrawing(await reader.device({ desktop, slower: 20 }))).visit();
      const figure = (n) => `<svg width="500" height="420"><rect width="480" height="400" fill="red" /></svg></p><p>Figure ${n}: A red box, number ${n}.`;
      const text = (n) => `This is paragraph ${n} of this paper. ${'It goes on for a while about red boxes and what is in them. '.repeat(6)}`;
      const buffer = await makeTextPdf('A made-up paper with red boxes', ['# 1 Introduction', ...[1, 2, 3, 4].flatMap((n) => [text(n), figure(n)]), '# 2 Results', ...Array.from({ length: 12 }, (_, i) => text(i + 5))]);
      await addWithoutPictures(page, pdfFile(buffer, 'boxes.pdf'));
      await page.evaluate(() => (location.hash += '/read'));
      await page.getByText('This is paragraph 9').click({ position: { x: 80, y: 10 } });
      await page.waitForSelector('.is-now');
      await page.waitForTimeout(800);
      // Safari doesn't hold the page in its place by itself, as Chromium does
      await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
      await page.evaluate(() => {
        const line = document.querySelector('.is-now').closest('[data-block]');
        const look = () => window.tops.push(Math.round(line.getBoundingClientRect().top));
        window.tops = [];
        look();
        // Told after the page's own observer and before the screen is drawn, so this is what the reader sees
        new ResizeObserver(look).observe(document.querySelector('.rd-page'));
        window.goOnDrawing();
      });
      await page.waitForFunction(() => document.querySelectorAll('.rd-figure img').length === 4);
      // The place for notes comes once the library has the paper
      await until(async () => (await library(reader)).length === 1, 'the paper is in the library');
      await page.waitForTimeout(1000);
      const tops = await page.evaluate(() => [...window.tops, Math.round(document.querySelector('.is-now').closest('[data-block]').getBoundingClientRect().top)]);
      assert(tops.length > 3, 'the pictures changed nothing');
      assert(Math.max(...tops) - Math.min(...tops) < 4, `the line moved: ${tops.join(', ')}`);
    });
  }

  browserTest('that was closed before it was saved comes back at its spot, and is saved whole into its project', async (reader) => {
    await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-p1`, name: 'Boxes' } });
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit(`library/project/${reader.id}-p1`);
    await page.getByRole('heading', { name: 'Boxes' }).waitFor();
    const id = await addWithoutPictures(page, pdfFile(await makePdf()));
    const spot = await readOn(page, device);
    await page.close();
    assert.deepEqual(await library(reader), []);

    const screen = await device.open(id);
    await screen.assertSpot(spot, 'the spot after the page was closed');
    await screen.page.locator('.rd-figure img').waitFor();
    const paper = await whole(reader, id);
    await reader.waitUntilSaved(id, spot);
    assert.equal(paper.title, 'A tiny made-up paper');
    await until(async () => (await reader.api('projects')).projects[0].paperIds.includes(id), 'it is in its project');
    await screen.assertSpot(spot, 'the spot once it is saved');

    // Nothing is left to do at the start after that
    await screen.page.close();
    const later = await device.visit('library');
    await later.getByText(paper.title).first().waitFor();
    await later.waitForTimeout(1500);
    assert.equal((await library(reader)).length, 1);
    const left = await later.evaluate(() => new Promise((resolve) => {
      const opening = indexedDB.open('smart_paper_unfinished_papers_v1');
      opening.onsuccess = () => (opening.result.transaction('papers').objectStore('papers').count().onsuccess = (e) => resolve(e.target.result));
    }));
    assert.equal(left, 0, 'the PDF is still kept on the device');
  });

  browserTest('several of which were closed before they were saved, whose pictures are cut one paper after the other', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit();
    const ids = [];
    for (const title of ['The first paper', 'The second paper']) {
      await page.evaluate(() => (location.hash = '#/'));
      ids.push(await addWithoutPictures(page, pdfFile(await makePdf(title))));
    }
    await page.close();
    await device.context.addInitScript(() => {
      window.holdDrawing = true;
      window.wasMissed = false;
      new MutationObserver(() => (window.wasMissed ||= Boolean(document.body?.textContent.includes('isn’t in your library')))).observe(document, { childList: true, subtree: true });
    });
    const later = await device.visit(`paper/${ids[1]}`);
    await later.getByRole('heading', { name: 'The second paper' }).waitFor();
    assert.equal(await later.evaluate(() => window.wasMissed), false, 'it was said to be missing at first');
    const underWay = () => later.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('smart_paper_unfinished_crashes_')).length);
    await until(async () => (await underWay()) > 0, 'the cutting begins');
    await later.waitForTimeout(1000);
    assert.equal(await underWay(), 1, 'a crash would count for both, and a phone needs the memory for both');
    await later.evaluate(() => window.goOnDrawing());
    for (const id of ids) await whole(reader, id);
  });

  browserTest('while another tab is opened, which leaves it alone and shows its pictures later', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit();
    const id = await addWithoutPictures(page, pdfFile(await makePdf()));
    const other = await device.visit(`paper/${id}`);
    // It has the paper for a moment, until it sees that the first tab is at it
    await other.getByText('This paper isn’t in your library').waitFor();
    await page.evaluate(() => window.goOnDrawing());
    await whole(reader, id);
    await other.evaluate(() => window.dispatchEvent(new Event('online')));
    await other.getByRole('heading', { name: 'A tiny made-up paper' }).waitFor();
    await other.evaluate(() => (location.hash += '/read'));
    await other.locator('.rd-figure img').waitFor();
    assert.equal((await library(reader)).length, 1);
  });

  browserTest('that the library does not take says so, stays open, and is saved later, also by the next start', async (reader) => {
    let isDown = true;
    reader.services.refuses = (req, pathname) => isDown && req.method === 'POST' && pathname === '/api/papers';
    const device = await reader.device();
    const page = await device.visit();
    const ids = [];
    for (const title of ['The first paper', 'The second paper']) {
      if (ids.length) await page.evaluate(() => (location.hash = '#/'));
      await openAddSheet(page);
      await page.setInputFiles('#paper-file-input', pdfFile(await makePdf(title)));
      await opened(page);
      ids.push(idOn(page));
      await page.locator('.notice-error').getByText('could not be saved to your library yet').waitFor();
    }
    // One that is not open can be gone back to
    await page.evaluate((id) => (location.hash = `#/paper/${id}`), ids[0]);
    await page.getByRole('heading', { name: 'The first paper' }).waitFor();
    await page.close();
    const later = await device.visit('library');
    await later.waitForTimeout(1500);
    assert.deepEqual(await library(reader), []);
    isDown = false;
    await later.evaluate(() => window.dispatchEvent(new Event('online')));
    for (const id of ids) await whole(reader, id);
    assert.equal((await library(reader)).length, 2);
    await later.getByText('The first paper').first().waitFor();
  });

  browserTest('whose saving got through without an answer is not saved over what was changed since', async (reader) => {
    const device = await reader.device();
    await device.context.route('**/api/papers', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await route.fetch();
      await route.abort();
    });
    const page = await device.visit();
    await openAddSheet(page);
    await page.setInputFiles('#paper-file-input', pdfFile(await makePdf()));
    await opened(page);
    const id = idOn(page);
    await until(async () => (await library(reader)).length === 1, 'the paper is in the library');
    await page.close();
    await reader.api(`papers/${id}/reading`, { method: 'PATCH', body: { patch: { shelf: 'read', rating: 5 } } });
    await device.visit();
    await whole(reader, id);
    const [{ shelf, rating }] = await library(reader);
    assert.deepEqual([shelf, rating], ['read', 5]);
  });

  browserTest('that is deleted before it was saved does not come back', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit();
    page.on('dialog', (dialog) => dialog.accept());
    await addWithoutPictures(page, pdfFile(await makePdf()));
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Delete paper' }).click();
    await page.evaluate(() => window.goOnDrawing());
    await page.waitForFunction(() => location.hash === '#/library');
    assert.equal(await page.locator('.notice-error').count(), 0);
    await page.waitForTimeout(1500);
    await page.reload();
    await page.waitForTimeout(1500);
    assert.deepEqual(await library(reader), []);
  });

  browserTest('that is not saved yet is not thrown away by signing out without a question', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    await device.context.route('**/cdn-cgi/access/logout', (route) => route.fulfill({ status: 204 }));
    const page = await device.visit();
    const asked = [];
    page.on('dialog', (dialog) => {
      asked.push(dialog.message());
      return dialog.dismiss();
    });
    const signOut = async (from) => {
      await from.evaluate(() => (location.hash = '#/'));
      await from.getByRole('button', { name: 'Settings' }).filter({ visible: true }).first().click();
      await from.getByRole('button', { name: 'Sign out' }).click();
    };
    const id = await addWithoutPictures(page, pdfFile(await makePdf()));
    await signOut(page);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /^“A tiny made-up paper” is still being added/);
    await page.getByRole('button', { name: 'Close' }).filter({ visible: true }).first().click();
    await page.evaluate(() => window.goOnDrawing());
    await whole(reader, id);
    await page.waitForTimeout(500);

    // Nothing can get lost any more, so nothing is asked
    const left = page.waitForRequest('**/cdn-cgi/access/logout');
    await signOut(page);
    await left;
    assert.equal(asked.length, 1);

    await page.close();
    const again = await device.visit();
    again.on('dialog', (dialog) => dialog.accept());
    await addWithoutPictures(again, pdfFile(await makePdf('Another paper')));
    const leftAgain = again.waitForRequest('**/cdn-cgi/access/logout');
    await signOut(again);
    await leftAgain;
    assert.equal((await library(reader)).length, 1);
  });

  browserTest('while the pictures of another are still being cut, and both are saved whole', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit();
    const first = await addWithoutPictures(page, pdfFile(await makePdf('The first paper')));
    await page.evaluate(() => (location.hash = '#/'));
    const second = await addWithoutPictures(page, pdfFile(await makePdf('The second paper')));
    assert.notEqual(first, second);
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), first);
    await page.getByText('Loading the picture…').waitFor();
    await page.evaluate(() => window.goOnDrawing());
    await page.locator('.rd-figure img').waitFor();
    assert.equal((await whole(reader, first)).title, 'The first paper');
    assert.equal((await whole(reader, second)).title, 'The second paper');
  });

  browserTest('on a device that keeps nothing, where it opens only when it can be saved', async (reader) => {
    const page = await (await holdsDrawing(await reader.device())).visit();
    await openAddSheet(page);
    await page.evaluate(() => {
      IDBFactory.prototype.open = () => { throw new Error('Nothing is kept here'); };
      window.holdDrawing = true;
    });
    await page.setInputFiles('#paper-file-input', pdfFile(await makePdf()));
    await page.getByText('Preparing figures').first().waitFor();
    await page.waitForTimeout(500);
    assert(!page.url().includes('#/paper/'), 'it is open and could get lost');
    await page.evaluate(() => window.goOnDrawing());
    await opened(page);
    await whole(reader, idOn(page));
  });

  browserTest('whose pictures can not be cut, or have crashed the page before, is saved all the same', async (reader) => {
    const device = await holdsDrawing(await reader.device());
    const page = await device.visit();
    const id = await addWithoutPictures(page, pdfFile(await makePdf()));
    // What a canvas gives when it has no memory
    await page.evaluate(() => (HTMLCanvasElement.prototype.toDataURL = () => 'data:,'));
    await page.evaluate(() => window.goOnDrawing());
    await until(async () => (await library(reader)).length === 1, 'the paper is in the library');
    await page.getByRole('button', { name: /^listen/i }).first().click();
    await page.getByText('This picture could not be loaded').waitFor();

    await page.evaluate(() => (location.hash = '#/'));
    const crashed = await addWithoutPictures(page, pdfFile(await makePdf('A paper that crashes')));
    assert.notEqual(crashed, id);
    await page.close();
    await device.context.addInitScript((id) => {
      if (location.protocol !== 'about:') localStorage[`smart_paper_unfinished_crashes_${id}`] ??= '2';
    }, crashed);
    const later = await device.visit(`paper/${crashed}`);
    await later.getByText('added without them').waitFor();
    const { segments } = (await reader.api(`papers?ids=${crashed}`)).papers[0];
    assert(segments.length > 3 && !segments.some((s) => s.assetKey || s.pageAssetKey), 'it names pictures that it does not have');
  });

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
    await page.getByRole('button', { name: 'Add from this link' }).click();
    await page.waitForSelector('#arxiv-problem');
    await page.fill('#arxiv-url-input', 'https://arxiv.org/abs/2501.10000');
    await page.getByRole('button', { name: 'Add from this link' }).click();
    await assertListens(reader, page, 'first paragraph of this paper');
  });

  browserTest('from arXiv, with pictures of only the pages that something shows', async (reader) => {
    const { asked, outside } = countedArxiv(await makePaged());
    reader.services.outside = outside;
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', 'https://arxiv.org/abs/2501.10000');
    await page.getByRole('button', { name: 'Add from this link' }).click();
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

  /** Adds a link with the sheet, and answers where that led */
  const addLink = async (page, link) => {
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', link);
    await page.getByRole('button', { name: 'Add from this link' }).click();
  };
  const HTML = { headers: { 'content-type': 'text/html; charset=utf-8' } };

  browserTest('from a link to a PDF anywhere on the web', async (reader) => {
    const pdf = await makePdf();
    reader.services.outside = (url) => (url === 'https://drops.example.org/course/reading.pdf' ? new Response(pdf, { headers: { 'content-type': 'application/pdf' } }) : undefined);
    const page = await (await reader.device()).visit();
    await addLink(page, 'https://drops.example.org/course/reading.pdf');
    const paper = await assertListens(reader, page, 'first paragraph of this paper');
    assert.equal(paper.readBy.from, 'pdf');
  });

  browserTest('from a link to an article, with its picture and without the menu, and once', async (reader) => {
    const words = 'Drops of oil float in water for as long as anybody has watched them, and nobody has seen one sink by itself. ';
    const article = `<!DOCTYPE html><html><head><title>Why drops float | Drops Weekly</title><meta property="og:site_name" content="Drops Weekly"><meta name="author" content="Ann Lee"><meta property="article:published_time" content="2020-03-04T10:00:00Z"></head>
      <body><nav><a href="/">Home</a> <a href="/more">Menu of the site</a></nav><article><h1>Why drops float</h1><p>${words.repeat(3)}</p><h2>The first reason</h2><p>${words.repeat(3)}</p>
      <figure><img src="/drop.svg" alt="A drop"><figcaption>Figure 1. A drop in a glass.</figcaption></figure><h2>The second reason</h2><p>Its energy is \\(E = mc^2\\) at least. ${words.repeat(3)}</p></article>
      <script>document.title = 'It ran'</script><footer>Subscribe to our letter</footer></body></html>`;
    const drop = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="teal"/></svg>';
    let pages = 0;
    reader.services.outside = (url) => {
      if (url.startsWith('https://drops.example.org/float')) return ++pages && new Response(article, HTML);
      if (url === 'https://drops.example.org/drop.svg') return new Response(drop, { headers: { 'content-type': 'image/svg+xml' } });
    };
    const page = await (await reader.device({ desktop: true })).visit();
    await addLink(page, 'https://drops.example.org/float?utm_source=mail');
    const paper = await assertListens(reader, page, 'Drops of oil float in water');
    assert.deepEqual([paper.title, paper.authors, paper.venue, paper.publishedOn, paper.sourceRef], ['Why drops float', 'Ann Lee', 'Drops Weekly', '2020-03-04', 'https://drops.example.org/float']);
    assert.deepEqual(paper.segments.filter((s) => s.type === 'heading').map((s) => s.displayText), ['The first reason', 'The second reason']);
    const all = paper.segments.map((s) => s.displayText).join(' ');
    assert.ok(all.includes('$E = mc^2$') && !/Menu of the site|Subscribe/.test(all), all);
    const { assets } = await until(async () => {
      const kept = await reader.api(`papers/${paper.id}/assets`);
      return Object.keys(kept.assets).length > 0 && kept;
    }, 'its picture is in the library');
    assert.deepEqual(Object.keys(assets), ['figure_1']);
    await page.goto(`${new URL(page.url()).origin}/#/paper/${paper.id}`);
    await page.getByText('drops.example.org, published').waitFor();
    assert.equal(await page.getByText(/^\d+ pages?$/).count(), 0);

    // The same link again opens it, and nothing is fetched
    await page.goto(`${new URL(page.url()).origin}/#/library`);
    await page.fill('.search-field input', 'https://drops.example.org/float#second');
    await page.getByRole('button', { name: 'Add this link' }).click();
    await page.waitForURL(new RegExp(`paper/${paper.id}`));
    assert.equal(pages, 1);
    assert.equal((await reader.api('papers?fields=summary')).papers.length, 1);
  });

  browserTest('from a site that refuses, or a page without an article: it says what to do instead', async (reader) => {
    reader.services.outside = (url) => {
      if (url.startsWith('https://closed.example.org')) return new Response('No', { status: 403, ...HTML });
      if (url.startsWith('https://empty.example.org')) return new Response('<html><body><div id="root"></div></body></html>', HTML);
    };
    const page = await (await reader.device()).visit();
    await openAddSheet(page);
    await page.fill('#arxiv-url-input', 'https://a.example.org/1 https://a.example.org/2');
    await page.getByRole('button', { name: 'Add from this link' }).click();
    assert.match(await page.locator('#arxiv-problem').innerText(), /one link at a time/);
    await page.fill('#arxiv-url-input', 'https://closed.example.org/essay');
    await page.getByRole('button', { name: 'Add from this link' }).click();
    await page.getByText('closed.example.org does not let apps fetch this').waitFor();
    await addLink(page, 'https://empty.example.org/app');
    await page.getByText('No article could be read on this page').waitFor();
    assert.equal((await reader.api('papers?fields=summary')).papers.length, 0);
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
    await page.getByRole('button', { name: /^(listen|resume)/i }).first().click();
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
