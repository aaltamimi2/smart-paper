// The queue: own picks first, then recommendations, in an order the reader can change, and it never runs out.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { archiveTitles, madeUpArxiv } from './support/archive.js';
import { longPaper, shortPaper } from './support/paper.js';

const TITLES = ['Molecular simulation of lipid membranes', 'Learned forces for molecular simulation', 'Membrane simulation with fewer beads'];
const DIVIDER = '---';
/** The title inside the PDF of every recommended paper */
const DOWNLOADED = 'A paper from the archive';

/** Adds three short papers, the first of them the newest in the library. `minutes` is how long each claims to last. */
async function fillLibrary(reader, minutes) {
  const ids = [];
  for (const [i, title] of TITLES.entries()) ids.push(await reader.addPaper(shortPaper, { title, minutes, createdAt: 10 - i, updatedAt: 10 - i }));
  return ids;
}

/** The archive, and the address of every PDF that is downloaded from it */
function countDownloads(reader, pdf) {
  const answer = madeUpArxiv(pdf);
  const downloads = [];
  reader.services.outside = (url) => {
    if (url.includes('/pdf/')) downloads.push(url);
    return answer(url);
  };
  return { downloads };
}

const queueOf = async (reader) => (await reader.api('queue')).paperIds;

async function openQueue(page) {
  await page.locator('.queue-button:visible').first().click();
  await page.waitForSelector('.queue-list');
}

const rows = (page) =>
  page.locator('.queue-list > li').evaluateAll(
    (list, divider) => list.map((row) => (row.className.includes('divider') ? divider : row.querySelector('.cover-link').textContent)),
    DIVIDER
  );

async function dragRow(page, from, to) {
  const row = (i) => page.locator('.queue-list > li').nth(i);
  await row(from).scrollIntoViewIfNeeded();
  const a = await row(from).boundingBox();
  const b = await row(to).boundingBox();
  const x = a.x + a.width - 20;
  await page.mouse.move(x, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, b.y + b.height / 2, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(250);
}

browserTests('The queue', () => {
  browserTest('keeps the order the reader gives it', async (reader) => {
    const papers = await fillLibrary(reader, 30);
    reader.services.outside = madeUpArxiv(await makePdf(DOWNLOADED));
    const page = await (await reader.device()).visit('library');
    for (const title of [TITLES[2], TITLES[1]]) await page.locator(`[aria-label="Add ${title} to the queue"]:visible`).first().click();
    await openQueue(page);
    await until(async () => (await rows(page)).length > 6, 'recommendations come after the own picks');
    const before = await rows(page);
    assert.deepEqual(before.slice(0, 3), [TITLES[2], TITLES[1], DIVIDER]);

    // A recommendation dragged among the own picks becomes one
    await dragRow(page, 4, 1);
    const after = await rows(page);
    assert.deepEqual([after[0], ...after.slice(2, 4)], [TITLES[2], TITLES[1], DIVIDER]);
    // It is downloaded at once, and then has the title that is in the file
    assert([before[4], DOWNLOADED].includes(after[1]), `${after[1]} was pulled up instead of ${before[4]}`);
    const saved = await until(async () => {
      const queue = await queueOf(reader);
      return queue.length === 3 && queue;
    }, 'the queue is saved');
    assert.deepEqual([saved[0], saved[2]], [papers[2], papers[1]]);

    assert(archiveTitles.includes(before[4]));

    // With the keyboard
    await page.locator('.queue-grip').first().focus();
    await page.keyboard.press('ArrowDown');
    await until(async () => (await rows(page))[1] === TITLES[2], 'the arrow key moves the row');
    await until(async () => (await queueOf(reader))[1] === papers[2], 'the new order is saved');

    const order = await rows(page);
    await page.reload();
    await openQueue(page);
    // The end may have been filled up with another recommendation
    await until(async () => (await rows(page)).length >= order.length, 'the queue is back');
    assert.deepEqual((await rows(page)).slice(0, order.length), order, 'after a reload');
  });

  browserTest('forgets a recommendation that was removed', async (reader) => {
    await fillLibrary(reader, 30);
    reader.services.outside = madeUpArxiv(await makePdf(DOWNLOADED));
    const page = await (await reader.device()).visit('library');
    await openQueue(page);
    await until(async () => (await rows(page)).length > 6, 'recommendations');
    const [, , removed] = await rows(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: `Remove ${removed}`, exact: true }).click();
    await until(async () => !(await rows(page)).includes(removed), 'it goes away');
    await page.reload();
    await openQueue(page);
    await until(async () => (await rows(page)).length > 6, 'recommendations after a reload');
    assert(!(await rows(page)).includes(removed), 'it came back');
  });

  browserTest('plays the own picks and then recommendations, with the phone locked', async (reader) => {
    // So short that the next paper is fetched while this one plays
    const [first, second] = await fillLibrary(reader, 3);
    await reader.api('queue', { method: 'PUT', body: { paperIds: [second] } });
    reader.services.outside = madeUpArxiv(await makePdf(DOWNLOADED));
    reader.services.studio = true;
    const screen = await (await reader.device({ settings: { playbackRate: 10 } })).open(first);
    const { page } = screen;
    await screen.play();
    await screen.hide(true);
    await page.evaluate(() => {
      // A locked phone draws nothing
      window.requestAnimationFrame = () => 0;
      window.testOpened = [];
      setInterval(() => {
        const paper = location.hash.split('/')[2];
        if (window.testOpened.at(-1) !== paper) window.testOpened.push(paper);
      }, 10);
    });
    await page.waitForFunction(() => window.testOpened.length >= 4, null, { timeout: 60_000 });
    const opened = await page.evaluate(() => window.testOpened);
    assert.deepEqual(opened.slice(0, 2), [first, second], 'own picks come first');
    const { papers } = await reader.api('papers');
    assert(papers.some((p) => p.id === opened[2]), 'the recommended paper is in the library');
  });

  browserTest('a recommended paper joins the library when it starts, also when the first try to save it fails', async (reader) => {
    const [first] = await fillLibrary(reader, 3);
    const archive = countDownloads(reader, await makePdf(DOWNLOADED));
    reader.services.studio = true;
    let refused = 0;
    reader.services.refuses = (req, pathname) => req.method === 'POST' && pathname === '/api/papers' && ++refused === 1;
    const screen = await (await reader.device({ settings: { playbackRate: 3 } })).open(first);
    const { page } = screen;
    /** Which paper each passage was said to be from, for the server to save it */
    const named = [];
    page.on('request', (r) => r.url().endsWith('/api/tts/fish') && named.push(r.postDataJSON().paperId));
    await screen.play();
    const isPrepared = () => reader.services.recorded.some(([, text]) => text.includes('very quick to read aloud'));
    await until(isPrepared, 'the opening of the recommended paper is recorded ahead of time', 30_000);
    assert(page.url().includes(first), 'the first paper ended too early to tell');
    assert.equal((await reader.api('papers')).papers.length, TITLES.length, 'it joined before it was played');
    assert.equal(refused, 0, 'it was sent to the library before it was played');
    assert.deepEqual(new Set(named), new Set([first, undefined]), 'only the paper in the library can have its passages saved by the server');

    await page.waitForFunction((id) => !location.hash.includes(id), first, { timeout: 60_000 });
    const joined = await until(async () => (await reader.api('papers')).papers.find((p) => p.title === DOWNLOADED), 'it joins the library', 20_000);
    assert(refused > 1, 'the first try was not refused');
    assert.equal(joined.shelf, 'reading');
    assert(page.url().includes(joined.id), 'another paper joined');
    await until(async () => (await screen.spot()).passage === 1, 'it is read on');
    await screen.hide(true);
    await until(() => reader.savedSpot(joined.id).spot?.segmentIndex >= 1, 'the library has its reading spot');
    const saved = async () => (await reader.api(`papers/${joined.id}/audio?voiceId=536d3a5e000945adb7038665781a4aca`)).audio;
    await until(async () => Object.keys(await saved()).length > 2, 'what was recorded ahead of time is saved');
    assert.equal(archive.downloads.length, new Set(archive.downloads).size, 'a paper was downloaded twice');
  });

  browserTest('a paper that was downloaded ahead joins the library when it is moved among the own picks', async (reader) => {
    const [first] = await fillLibrary(reader, 3);
    const archive = countDownloads(reader, await makePdf(DOWNLOADED));
    reader.services.studio = true;
    const screen = await (await reader.device()).open(first);
    const { page } = screen;
    await screen.play();
    await openQueue(page);
    await until(async () => (await rows(page)).includes(DOWNLOADED), 'the next paper is downloaded', 30_000);
    assert.equal((await reader.api('papers')).papers.length, TITLES.length, 'it joined before it was played');
    // An own pick makes room above the recommendations
    await page.keyboard.press('Escape');
    await page.evaluate(() => (location.hash = '#/library'));
    await page.locator(`[aria-label="Add ${TITLES[1]} to the queue"]:visible`).first().click();
    await openQueue(page);
    await until(async () => (await rows(page))[0] === TITLES[1], 'the own pick comes first');
    assert.equal((await reader.api('papers')).papers.length, TITLES.length, 'it joined although it only waits');
    await dragRow(page, (await rows(page)).indexOf(DOWNLOADED), 0);
    const joined = await until(async () => (await reader.api('papers')).papers.find((p) => p.title === DOWNLOADED), 'it joins the library');
    await until(async () => (await queueOf(reader))[0] === joined.id, 'it is in the saved queue');
    assert.equal(archive.downloads.length, new Set(archive.downloads).size, 'a paper was downloaded twice');
  });

  browserTest('the end of a paper leaves the next one in view, and in the same view', async (reader) => {
    const first = await reader.addPaper(shortPaper, { title: 'The paper that ends' });
    const second = await reader.addPaper(longPaper, { title: 'The paper after it' });
    await reader.api('queue', { method: 'PUT', body: { paperIds: [second] } });
    const screen = await (await reader.device({ desktop: true })).open(first);
    const { page } = screen;
    await screen.show('Watch');
    await page.locator('.vd-scroll [data-segment="2"]').first().click();
    if (!(await screen.isPlaying())) await screen.play();
    const strip = page.locator('.finish-strip');
    await strip.waitFor({ timeout: 20_000 });
    await page.waitForFunction((id) => location.hash.includes(id), second);
    assert.equal(await page.locator('dialog[open]').count(), 0, 'a sheet lies over the next paper');
    await page.locator('.vd-scroll').waitFor();
    assert.equal(await page.locator('.rd-scroll').count(), 0, 'the video ended with the paper');
    const stars = strip.getByRole('slider', { name: 'Your rating' });
    const { width, height } = await stars.boundingBox();
    await stars.click({ position: { x: width * 0.77, y: height / 2 } });
    await until(async () => (await reader.api('papers')).papers.find((p) => p.id === first).rating === 4, 'the rating is saved');
    await until(async () => (await strip.count()) === 0, 'the strip goes away');
    assert(await screen.isPlaying(), 'the next paper stopped');
  });

  browserTest('on a phone, the paper that ended can be told by its title', async (reader) => {
    const title = 'A short made-up paper about the bending of membranes';
    const first = await reader.addPaper(shortPaper, { title });
    await reader.api('queue', { method: 'PUT', body: { paperIds: [await reader.addPaper()] } });
    const screen = await (await reader.device()).open(first);
    await screen.tapSentence(2, 'last');
    const shown = screen.page.locator('.finish-strip strong');
    await shown.waitFor({ timeout: 20_000 });
    const { hidden, width } = await shown.evaluate((el) => ({ hidden: el.scrollHeight - el.clientHeight + el.scrollWidth - el.clientWidth, width: el.clientWidth }));
    assert(hidden <= 2, `${hidden} pixels of the title are cut off`);
    assert(width > 200, `the title has ${width} pixels`);
  });

  browserTest('on a phone, its sheet stands at the lower edge and can be pulled down, like the contents of a paper', async (reader) => {
    const page = await (await reader.device()).visit();
    await openQueue(page);
    await page.waitForTimeout(400);
    const sheet = page.locator('dialog.sheet[open]');
    const edge = await sheet.boundingBox();
    const { width, height } = page.viewportSize();
    assert.deepEqual([edge.x, edge.width, Math.round(edge.y + edge.height)], [0, width, height]);
    const { x, y } = await sheet.locator('h2').boundingBox();
    await page.mouse.move(x + 5, y + 5);
    await page.mouse.down();
    await page.mouse.move(x + 5, y + 140, { steps: 5 });
    await page.mouse.up();
    await sheet.waitFor({ state: 'detached' });
  });

  browserTest('a tapped paper that has to be fetched first says that it plays when it is ready', async (reader) => {
    const [first] = await fillLibrary(reader);
    reader.services.outside = madeUpArxiv(await makePdf(DOWNLOADED));
    const screen = await (await reader.device({ desktop: true })).open(first);
    const { page } = screen;
    await openQueue(page);
    await until(async () => (await rows(page)).length > 4, 'recommendations');
    const picked = (await rows(page)).at(-1);
    await page.getByRole('button', { name: `Play ${picked} now` }).click();
    await page.locator('.queue-row', { hasText: picked }).getByText('Plays when it’s ready').waitFor();
    await page.waitForFunction((id) => !location.hash.includes(id), first, { timeout: 30_000 });
  });

  browserTest('reading papers in turn searches the archives once, and a paper new among the last six searches again', async (reader) => {
    const subjects = ['lipid membranes', 'crystal growth', 'protein folding', 'machine translation', 'solar cells', 'bird migration', 'galaxy clusters'];
    const papers = [];
    for (const [i, title] of subjects.entries()) papers.push(await reader.addPaper(longPaper, { title, abstract: `On ${title}.`, shelf: 'reading', createdAt: 10 - i, updatedAt: 10 - i }));
    const page = await (await reader.device({ desktop: true })).visit('library');
    const searches = [];
    // Answered here, because the server leaves three seconds between searches of arXiv, which the other tests wait for too
    await page.route('**/api/suggestions', (route) => {
      searches.push(route.request().postDataJSON().groups.flat());
      return route.fulfill({ json: { papers: [], complete: true } });
    });

    /** Opens a paper and moves on in it, which makes it the one that was read last */
    const read = async (index, passage) => {
      await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), papers[index]);
      await page.locator(`.rd-scroll [data-segment="${passage}"]`).first().click();
      await until(() => reader.savedSpot(papers[index]).spot?.segmentIndex === passage, 'the reading spot is saved');
    };
    // On an old phone the first search has to wait until the library has been gone through
    const devtools = await page.context().newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 20 });
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), papers[1]);
    // At a twentieth of its speed, that takes GitHub's machines about as long as `until` waits by itself
    await until(() => searches.length > 0, 'the papers are searched for', 45_000);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    assert(searches[0].includes(subjects[1]), 'searched before the library was known');
    for (const [index, passage] of [[1, 2], [0, 2], [1, 3], [0, 3], [6, 2]]) await read(index, passage);
    assert.equal(searches.length, 1, 'the same six papers were searched for again');
    assert(!searches[0].includes(subjects[6]));

    await read(0, 2);
    await until(() => searches.length > 1, 'the paper that joined the last six is searched for');
    assert.equal(searches.length, 2);
    assert(searches[1].includes(subjects[6]));
    assert(!searches[1].includes(subjects[5]), 'more than six papers were searched for');
  });
});
