// The queue: own picks first, then recommendations, in an order the reader can change, and it never runs out.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { archiveTitles, madeUpArxiv } from './support/archive.js';
import { shortPaper } from './support/paper.js';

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
    await until(async () => (await rows(page)).length === order.length, 'the queue is back');
    assert.deepEqual(await rows(page), order, 'after a reload');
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
});
