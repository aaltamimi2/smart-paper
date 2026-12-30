// What the app does when something fails on the way: it says so on the screen that is open, tries again, and keeps
// what the reader did.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, makeTextPdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
import { longPaper, shortPaper } from './support/paper.js';

const TITLE = 'The only paper';
const NO_SIGNAL = 'No connection. Try again when you are back online.';

const pdfFile = (buffer, name = 'tiny.pdf') => ({ name, mimeType: 'application/pdf', buffer });
const pressAdd = (page) => page.getByRole('button', { name: /^add/i }).first().click();

async function addFile(page, file) {
  await pressAdd(page);
  await page.setInputFiles('#paper-file-input', file);
}

async function addLink(page, link) {
  await pressAdd(page);
  await page.fill('#arxiv-url-input', link);
  await page.getByRole('button', { name: 'Add from this link' }).click();
}

/** Something that a test holds back until it calls `release` */
function gate() {
  let release;
  const open = new Promise((resolve) => (release = resolve));
  return { open, release };
}

const recordingsOnDevice = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const opening = indexedDB.open('smart_paper_audio_cache_v1');
        opening.onsuccess = () => {
          const keys = opening.result.transaction('audio_chunks').objectStore('audio_chunks').getAllKeys();
          keys.onsuccess = () => (opening.result.close(), resolve(keys.result));
        };
      })
  );

browserTests('When something fails', () => {
  browserTest('the studio voice reads although the first question about its key got lost', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(longPaper);
    const device = await reader.device();
    let asked = 0;
    await device.context.route('**/api/health', (route) => (++asked === 1 ? route.abort() : route.fallback()));
    const { page } = await device.open(paper);
    await page.getByText('Studio voice', { exact: true }).waitFor({ state: 'attached' });
    await page.waitForTimeout(300);
    assert.equal(asked, 2, 'it is asked until it has answered once');
  });

  browserTest('adding a paper without a signal says so', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const device = await reader.device();
    const page = await device.visit('library');
    await page.getByText(TITLE).first().waitFor();
    await device.context.setOffline(true);
    for (const add of [() => addFile(page, pdfFile(Buffer.from('any'))), () => addLink(page, '2501.10000'), () => addLink(page, '2501.10000 2501.10001')]) {
      await add();
      await page.locator('.notice-error').getByText(NO_SIGNAL).waitFor();
      await page.locator('.notice-error button').click();
    }
  });

  browserTest('a paper joins the project it was added from, also when another is added meanwhile', async (reader) => {
    const pdf = await makePdf('The paper for the project');
    const arxiv = madeUpArxiv(pdf);
    const download = gate();
    reader.services.outside = async (url) => {
      if (url.includes('/pdf/')) await download.open;
      return arxiv(url);
    };
    await reader.api('projects', { method: 'POST', body: { id: 'p1', name: 'Membranes' } });
    const page = await (await reader.device({ desktop: true })).visit('library/project/p1');
    await page.getByRole('heading', { name: 'Membranes' }).waitFor();
    await addLink(page, '2501.10000');
    await page.getByText('Downloading arXiv PDF').waitFor();
    await addFile(page, pdfFile(await makePdf('Another paper')));
    await until(async () => (await reader.api('papers')).papers.length === 1, 'the second paper is in the library');
    download.release();
    const [project] = await until(async () => {
      const { projects } = await reader.api('projects');
      return projects[0].paperIds.length > 0 && projects;
    }, 'the project has its paper');
    const { papers } = await reader.api('papers');
    assert.deepEqual(project.paperIds, papers.filter((p) => p.title === 'The paper for the project').map((p) => p.id));
  });

  browserTest('a passage from the library plays on a device that is full', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(shortPaper);
    const first = await reader.device();
    const before = await first.open(paper);
    await before.play();
    await until(() => reader.services.recorded.length >= 1, 'the passage is recorded');
    await before.pause();
    await before.close();

    const device = await reader.device();
    const page = await device.visit();
    const devtools = await device.context.newCDPSession(page);
    await devtools.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: 1 });
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await page.waitForSelector('#play-pause-btn');
    await page.getByText('Studio voice', { exact: true }).waitFor({ state: 'attached' });
    await page.click('#play-pause-btn');
    await page.waitForFunction(() => /0:0[1-9]/.test(document.querySelector('.time-readout').textContent));
  });

  browserTest('a passage from the library does not wait until the device has written it down', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(shortPaper);
    const before = await (await reader.device()).open(paper);
    const saved = before.page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/audio'));
    await before.play();
    await saved;
    await before.pause();
    await before.wait(500);
    await before.close();
    const recorded = reader.services.recorded.length;

    const device = await reader.device();
    // A write that never comes to its end: it stays open as long as something is asked of it
    await device.context.addInitScript(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (...args) {
        const askOn = () => (this.count().onsuccess = askOn);
        if (this.name === 'audio_chunks') askOn();
        return put.apply(this, args);
      };
    });
    const screen = await device.open(paper);
    await screen.play();
    await screen.recordingPlays();
    assert.equal(reader.services.recorded.length, recorded, 'the passage was made again');
  });

  browserTest('recordings that an earlier version kept on the device still play without the library', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(shortPaper);
    const device = await reader.device();
    const before = await device.open(paper);
    await before.play();
    await until(async () => (await recordingsOnDevice(before.page)).length > 0, 'a passage is on the device');
    await before.pause();
    // In the form of the earlier version, which made the database without the app's help
    await before.page.evaluate(async () => {
      const wait = (request) => new Promise((resolve) => (request.onsuccess = () => resolve(request.result)));
      const old = await wait(indexedDB.open('smart_paper_audio_cache_v1'));
      const records = await wait(old.transaction('audio_chunks').objectStore('audio_chunks').getAll());
      old.close();
      await wait(indexedDB.deleteDatabase('smart_paper_audio_cache_v1'));
      const opening = indexedDB.open('smart_paper_audio_cache_v1', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('audio_chunks', { keyPath: 'cacheKey' });
      const made = await wait(opening);
      for (const { cacheKey, record } of records) await wait(made.transaction('audio_chunks', 'readwrite').objectStore('audio_chunks').put({ cacheKey, record, savedAt: 1 }));
      made.close();
    });
    await before.close();
    const recorded = reader.services.recorded.length;
    reader.services.refuses = (req, pathname) => /\/audio|\/tts\//.test(pathname);
    const { page } = await device.open(paper);
    await page.click('#play-pause-btn');
    await page.waitForFunction(() => /0:0[1-9]/.test(document.querySelector('.time-readout').textContent));
    assert.equal(reader.services.recorded.length, recorded);
  });

  browserTest('recordings leave the device with their paper', async (reader) => {
    reader.services.studio = true;
    const [gone, kept] = [await reader.addPaper(shortPaper), await reader.addPaper(shortPaper)];
    const device = await reader.device();
    for (const paper of [gone, kept]) {
      const screen = await device.open(paper);
      await screen.play();
      await screen.wait(1500);
      await screen.close();
    }
    const page = await device.visit(`paper/${gone}`);
    const papersOnDevice = async () => [...new Set((await recordingsOnDevice(page)).map((key) => key.split('__')[0]))].sort();
    assert.deepEqual(await papersOnDevice(), [gone, kept].sort());
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Delete paper' }).click();
    await until(async () => (await papersOnDevice()).join() === kept, 'only the other paper is on the device');

    await device.context.route('**/cdn-cgi/access/logout', (route) => route.fulfill({ status: 204 }));
    await page.getByRole('button', { name: 'Settings' }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await until(async () => (await recordingsOnDevice(page)).length === 0, 'nothing is left after signing out');
  });

  browserTest('a goal that could not be loaded is not asked for again, and comes later', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const years = [new Date().getFullYear(), new Date().getFullYear() + 1];
    for (const year of years) await reader.api(`reading-goals/${year}`, { method: 'PUT', body: { target: 40 } });
    let isDown = true;
    reader.services.refuses = (req, pathname) => isDown && pathname === '/api/reading-goals';
    const page = await (await reader.device({ desktop: true })).visit();
    await page.getByText(TITLE).first().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText('Set a goal').count(), 0);
    isDown = false;
    await page.locator('.challenge-bar').getByText('40').waitFor();
  });

  browserTest('a search on Home waits for the library before it says that nothing matches', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const library = gate();
    reader.services.refuses = async (req, pathname) => pathname === '/api/papers' && (await library.open, false);
    const page = await (await reader.device({ desktop: true })).visit();
    await page.getByRole('textbox', { name: /^Search your papers/ }).fill('only');
    await page.waitForTimeout(300);
    assert.equal(await page.getByText('No papers in your library match').count(), 0);
    library.release();
    await page.getByText(TITLE).first().waitFor();
  });

  browserTest('a shared link that does not load says why', async (reader) => {
    const paper = await reader.addPaper(shortPaper, { title: TITLE });
    const { link } = await reader.api('preview-links', { method: 'POST', body: { scope: 'paper', paperId: paper } });
    const device = await reader.device();
    await device.context.route('**/api/auth/check', (route) => route.fulfill({ status: 401, json: { error: 'No session.' } }));
    await device.context.route('**/preview-api/**', (route) => route.fulfill({ status: 404, json: { error: 'This link is no longer valid.' } }));
    const page = await device.visit();
    await page.goto(`${new URL(page.url()).origin}/?preview=${link.token}#/paper/${paper}/read`);
    await page.getByRole('alert').getByText('This link is no longer valid.').waitFor();
  });

  browserTest('a change that the library does not take is said while reading', async (reader) => {
    const paper = await reader.addPaper(shortPaper, { title: TITLE });
    const { page } = await (await reader.device({ desktop: true })).open(paper);
    reader.services.refuses = (req, pathname) => pathname.endsWith('/reading');
    await page.getByRole('button', { name: /finish/i }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: 'Done' }).click();
    const said = page.locator('.pb-said').getByText('kept on this device');
    await said.waitFor();
    await page.locator('.pb-said').getByRole('button', { name: 'Dismiss' }).click();
    assert.equal(await said.count(), 0);
  });

  browserTest('a library that was asked for before a change does not undo it on the screen', async (reader) => {
    const paper = await reader.addPaper(shortPaper, { title: TITLE });
    const device = await reader.device();
    const late = gate();
    let lists = 0;
    await device.context.route(/\/api\/papers$/, async (route) => {
      if (route.request().method() !== 'GET' || ++lists !== 2) return route.fallback();
      const answer = await route.fetch();
      await late.open;
      await route.fulfill({ response: answer });
    });
    const page = await device.visit(`paper/${paper}`);
    const shelf = page.locator('.shelf-btn').first();
    await shelf.waitFor();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => lists === 2, 'the library is asked for again');
    await page.waitForTimeout(300);
    await shelf.click();
    await page.locator('.shelf-choice').getByRole('button', { name: 'Read', exact: true }).click();
    await until(async () => (await reader.api('papers')).papers[0].shelf === 'read', 'the change is saved');
    await page.waitForFunction(() => !localStorage.smart_paper_unsent_changes_v1);
    // Watches every state of the button from here on
    await page.evaluate(() => {
      const button = document.querySelector('.shelf-btn');
      window.testShelves = [button.textContent];
      new MutationObserver(() => window.testShelves.push(document.querySelector('.shelf-btn').textContent)).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    late.release();
    await until(() => lists >= 3, 'the library is asked for once more');
    await page.waitForTimeout(500);
    const words = (await page.evaluate(() => window.testShelves)).map((words) => words.split(' ')[0]);
    assert.deepEqual([...new Set(words)], ['Finished']);
  });

  browserTest('a PDF that can not be read leaves nothing running', async (reader) => {
    const page = await (await reader.device({ desktop: true })).visit();
    // A page without a letter on it, like a scan
    await addFile(page, pdfFile(await makeTextPdf('', [])));
    await page.locator('.notice-error').getByText('This PDF has no readable text').waitFor();
    await until(() => page.workers().length === 0, 'PDF.js has let go of the file');
  });

  browserTest('several files that are dropped at once, or during an import, are not passed over in silence', async (reader) => {
    const page = await (await reader.device({ desktop: true })).visit();
    await page.getByRole('button', { name: /^add/i }).first().waitFor();
    const drop = (...names) =>
      page.evaluate((names) => {
        const dataTransfer = new DataTransfer();
        for (const name of names) dataTransfer.items.add(new File(['any'], name, { type: 'application/pdf' }));
        window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      }, names);
    await drop('one.pdf', 'two.pdf');
    await page.locator('.notice-error').getByText('one file at a time').waitFor();
    const download = gate();
    reader.services.outside = async (url) => (url.includes('/pdf/') ? (await download.open, new Response('', { status: 404 })) : undefined);
    await addLink(page, '2501.10000');
    await page.getByText('Downloading arXiv PDF').waitFor();
    await drop('one.pdf');
    await page.locator('.notice-error').getByText('Another paper is still being added').waitFor();
    download.release();
  });

  browserTest('a paper that has all the tags it can have says so, and what was typed stays', async (reader) => {
    const tags = Array.from({ length: 19 }, (_, i) => `tag ${i + 1}`);
    const paper = await reader.addPaper(shortPaper, { tags });
    const page = await (await reader.device()).visit(`paper/${paper}`);
    await page.locator('.shelf-btn').first().click();
    const field = page.getByPlaceholder('New tag');
    await field.fill('the last one');
    await field.press('Enter');
    await page.getByText('A paper can have 20 tags').waitFor();
    await field.fill('one too many');
    await field.press('Enter');
    assert.equal(await field.inputValue(), 'one too many');
  });
});
