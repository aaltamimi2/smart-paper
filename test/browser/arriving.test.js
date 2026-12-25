// An article from Home opens once its text is in the library, while its pictures are still being sent.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makeTextPdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
import { Screen } from './support/screen.js';

const FIGURES = 8;
const VOICE = '536d3a5e000945adb7038665781a4aca';

const makePictures = () =>
  makeTextPdf('How honey settles', [
    '# 1 Introduction',
    ...Array.from({ length: FIGURES }, (_, i) => [
      `<svg width="300" height="150"><rect width="${100 + i * 10}" height="90" fill="red" /></svg>`,
      `Figure ${i + 1}: A red box, number ${i + 1}.`,
      `Paragraph ${i + 1} is about honey that settles slowly in cold water, and it goes on for a little while so that it is one.`,
    ]).flat(),
  ]);

/**
 * A phone on Home. Pictures and texts wait on their way to the library while `slow.pictures` or `slow.texts` is set.
 * `answer(picture)` can make the library refuse a picture. `sent` has every picture that got there, `downloads` every PDF.
 */
async function home(reader, { answer = () => false, device: options } = {}) {
  const arxiv = madeUpArxiv(await makePictures());
  const downloads = [];
  const sent = [];
  const slow = { pictures: true, texts: false };
  reader.services.outside = (url) => {
    if (url.includes('/pdf/')) downloads.push(url);
    return arxiv(url);
  };
  reader.services.refuses = async (req, pathname) => {
    const isPicture = req.method === 'PUT' && pathname.includes('/assets/');
    if (req.method === 'POST' && pathname === '/api/papers') await until(() => !slow.texts, 'texts are let through', 60_000);
    if (!isPicture) return false;
    if (slow.pictures) await until(() => !slow.pictures, 'pictures are let through', 60_000);
    if (answer(pathname)) return true;
    sent.push(pathname);
    return false;
  };
  const device = await reader.device(options);
  const papers = [0, 1].map((n) => ({ title: `Drops of honey, part ${n + 1}`, authors: 'A. Author', abstract: '', publishedOn: '2026-12-20', source: 'arxiv', ref: `2501.1000${n}`, venue: 'arXiv' }));
  await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
  const page = await device.visit('');
  await article(page, 0).waitFor();
  return { device, page, slow, sent, downloads };
}

const article = (page, i) => page.locator('.article h3 a').nth(i);
const opened = (page) => page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });
const library = async (reader) => (await reader.api('papers')).papers;
const picturesOf = async (reader, paperId) => Object.keys((await reader.api(`papers/${paperId}/assets`)).assets);

/** Every figure of the text is drawn */
const allDrawn = (page) =>
  page.waitForFunction(
    (count) => {
      const pictures = [...document.querySelectorAll('.rd-page img')];
      for (const picture of pictures) picture.loading = 'eager';
      return pictures.length === count && pictures.every((picture) => picture.naturalWidth > 0);
    },
    FIGURES
  );

async function assertAllArrive(reader, { sent }) {
  const [paper] = await library(reader);
  await until(async () => (await picturesOf(reader, paper.id)).length > FIGURES, 'all pictures are in the library', 20_000);
  assert.equal(sent.length, new Set(sent).size, 'a picture was sent twice');
}

browserTests('An article from Home', () => {
  browserTest('opens with all its pictures before the library has any, also on a device that keeps nothing', async (reader) => {
    const phone = await home(reader);
    const { page, slow, sent, downloads } = phone;
    await page.evaluate(() => (IDBFactory.prototype.open = () => { throw new Error('Nothing is kept here'); }));
    await article(page, 0).tap();
    await opened(page);
    assert.equal(await page.locator('dialog[open]').count(), 0, 'the sheet is still there');
    await page.getByRole('button', { name: /^listen/i }).first().tap();
    await allDrawn(page);
    assert.equal(sent.length, 0);
    slow.pictures = false;
    await assertAllArrive(reader, phone);
    assert.equal(downloads.length, 1);
  });

  browserTest('stays closed when its sheet was closed, and one that is tapped meanwhile opens', async (reader) => {
    const { page, slow } = await home(reader);
    slow.pictures = false;
    slow.texts = true;
    const [first, second] = [await article(page, 0).textContent(), await article(page, 1).textContent()];
    await article(page, 0).tap();
    await page.getByText('Saving to your library').first().waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).first().tap();
    await article(page, 1).tap();
    slow.texts = false;
    await opened(page);
    const id = page.url().split('/').pop();
    const papers = await library(reader);
    assert.equal(papers.length, 2, `${first} and ${second} are in the library`);
    assert.equal(id, papers.sort((a, b) => a.createdAt - b.createdAt)[1].id, 'the one whose sheet was closed opened');
  });

  browserTest('can be tapped again after its sheet was closed', async (reader) => {
    const { page, slow, sent, downloads } = await home(reader);
    slow.texts = true;
    await article(page, 0).tap();
    await page.getByText('Saving to your library').first().waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).first().tap();
    await article(page, 0).tap();
    slow.texts = false;
    await opened(page);
    assert.equal(sent.length, 0, 'it waited for its pictures');
    assert.equal(downloads.length, 1);
  });

  browserTest('that is played while its pictures are being sent keeps its recordings and its spot', async (reader) => {
    reader.services.studio = true;
    const phone = await home(reader, { device: { settings: { playbackRate: 4 } } });
    const { device, page, slow, sent } = phone;
    // It waits in the queue too, where a paper that was played must not come back
    await page.getByRole('button', { name: 'Add to queue' }).first().tap();
    await article(page, 0).tap();
    await opened(page);
    const [paper] = await library(reader);
    await page.getByRole('button', { name: /^listen/i }).first().tap();
    const screen = new Screen(page, device);
    await screen.ready();
    await until(async () => (await library(reader))[0].shelf === 'reading', 'it is on the Reading shelf');
    const recordings = async () => Object.keys((await reader.api(`papers/${paper.id}/audio?voiceId=${VOICE}`)).audio);
    await until(async () => (await recordings()).length > 1, 'its recordings are in the library');
    await until(async () => (await screen.spot()).passage >= 1, 'it reads on');
    if (await screen.isPlaying()) await screen.pause();
    await screen.wait(500);
    const spot = await screen.spot();
    assert.equal(sent.length, 0, 'pictures were sent already');

    slow.pictures = false;
    await assertAllArrive(reader, phone);
    await screen.wait(800);
    await screen.assertSpot(spot, 'the spot moved when the pictures had arrived');
    await reader.waitUntilSaved(paper.id, spot);
    assert.deepEqual((await reader.api('queue')).paperIds, [], 'it is in the queue again');
    await screen.reload();
    await screen.assertSpot(spot, 'the spot after a reload');
  });

  browserTest('whose picture is refused stays added, and the rest is sent when the app is looked at again', async (reader) => {
    let refusals = 1;
    const phone = await home(reader, { answer: () => refusals-- > 0 });
    const { device, page, slow, downloads } = phone;
    await page.getByRole('button', { name: 'Add to queue' }).first().tap();
    await article(page, 0).tap();
    await opened(page);
    slow.pictures = false;
    await until(() => refusals < 0, 'a picture is refused');
    await page.waitForTimeout(1500);
    const [paper] = await library(reader);
    assert((await picturesOf(reader, paper.id)).length <= FIGURES, 'nothing was left to send');
    assert.equal(await page.locator('.notice-error').count(), 0, 'an error is shown');
    await page.evaluate(() => (location.hash = '#/'));
    await page.locator('.queue-button:visible').first().tap();
    await page.locator('.queue-row', { hasText: 'How honey settles' }).first().waitFor();
    assert.equal(await page.getByText('Could not be added').count(), 0);

    const screen = new Screen(page, device);
    await screen.hide(true);
    await screen.hide(false);
    await assertAllArrive(reader, phone);
    assert.equal(downloads.length, 1);
  });

  browserTest('sends no picture twice when the signal comes back or the app is looked at in the meantime', async (reader) => {
    const phone = await home(reader);
    const { device, page, slow } = phone;
    await article(page, 0).tap();
    await opened(page);
    const screen = new Screen(page, device);
    await screen.hide(true);
    await screen.hide(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(500);
    slow.pictures = false;
    await assertAllArrive(reader, phone);
    await page.waitForTimeout(800);
    await assertAllArrive(reader, phone);
  });

  browserTest('gets all its pictures after the app was closed while they were being sent', async (reader) => {
    const phone = await home(reader);
    const { device, page, slow, downloads } = phone;
    await article(page, 0).tap();
    await opened(page);
    // The pictures wait on this device before the first of them is sent
    await page.waitForTimeout(700);
    await page.close();
    const [paper] = await library(reader);
    const { page: later } = await device.open(paper.id);
    await allDrawn(later);
    slow.pictures = false;
    await until(async () => (await picturesOf(reader, paper.id)).length > FIGURES, 'all pictures are in the library', 20_000);
    assert.equal(downloads.length, 1, 'the PDF was downloaded again');
  });

  browserTest('that was to be played from the queue starts before its pictures are sent', async (reader) => {
    const { page } = await home(reader);
    await page.getByRole('button', { name: 'Add to queue' }).first().tap();
    await page.locator('.queue-button:visible').first().tap();
    await page.locator('.queue-row').first().getByRole('button', { name: /^Play .* now$/ }).tap();
    await page.waitForFunction(() => window.testSaid.length > 3, null, { timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector('.queue-list, .queue-sheet, dialog[open]').querySelector('.cover img')?.naturalWidth > 0);
  });
});
