// Shelves and the queue while there is no signal: what changes is kept on the device and sent later.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const TITLES = ['The first paper', 'The second paper', 'The third paper'];

async function fillLibrary(reader) {
  const ids = [];
  for (const title of TITLES) ids.push(await reader.addPaper(shortPaper, { title }));
  return ids;
}

const shelves = async (reader) => Object.fromEntries((await reader.api('papers')).papers.map((p) => [p.id, p.shelf]));
const queueOf = async (reader) => (await reader.api('queue')).paperIds;
const setQueue = (reader, paperIds) => reader.api('queue', { method: 'PUT', body: { paperIds } });

const shelfButton = (page, name) => page.locator('.shelf-choice').getByRole('button', { name, exact: true });
const isOn = async (page, name) => (await shelfButton(page, name).getAttribute('aria-pressed')) === 'true';
const openShelves = (page) => page.locator('.shelf-btn').click();

browserTests('Without a signal', () => {
  browserTest('a paper that ends counts as read, and the next one leaves the queue, once it is back', async (reader) => {
    const [first, second, third] = await fillLibrary(reader);
    await setQueue(reader, [second, third]);
    const device = await reader.device();
    const screen = await device.open(first);
    const { page } = screen;
    await screen.wait(500);
    await device.context.setOffline(true);
    await screen.tapSentence(2);
    await page.getByText('You finished this paper').waitFor({ timeout: 20_000 });
    await page.getByText('No connection right now').waitFor();
    await page.waitForFunction((id) => location.hash.includes(id), second);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    // Meanwhile another device adds a paper
    await setQueue(reader, [second, third, first]);
    assert.equal((await shelves(reader))[first], undefined);

    await device.context.setOffline(false);
    await until(async () => (await shelves(reader))[first] === 'read', 'the first paper is on the Read shelf');
    await until(async () => (await shelves(reader))[second] === 'reading', 'the second one is being read');
    await until(async () => (await queueOf(reader))[0] === third, 'the second one has left the queue');
    assert.deepEqual(await queueOf(reader), [third, first], 'what the other device added is lost');
  });

  browserTest('a change outlives the page, and shows until it is saved', async (reader) => {
    const [first, second] = await fillLibrary(reader);
    await setQueue(reader, [second]);
    const page = await (await reader.device()).visit('library');
    const isChange = (req, pathname) => (req.method === 'PATCH' && pathname.endsWith('/reading')) || (req.method === 'PUT' && pathname.endsWith('/queue'));
    reader.services.refuses = isChange;
    await page.locator(`[aria-label="Add ${TITLES[0]} to the queue"]:visible`).first().click();
    await page.getByText('kept on this device').waitFor();
    await page.evaluate((id) => (location.hash = `#/paper/${id}`), first);
    await openShelves(page);
    await shelfButton(page, 'Read').click();
    await until(() => isOn(page, 'Read'), 'the paper is on the Read shelf here');
    await page.reload();
    await openShelves(page);
    assert(await isOn(page, 'Read'), 'the change is gone after a reload');
    assert.equal((await shelves(reader))[first], undefined);
    reader.services.refuses = () => false;
    await page.reload();
    await until(async () => (await shelves(reader))[first] === 'read', 'the shelf is saved');
    await until(async () => (await queueOf(reader)).length === 2, 'the queue is saved');
    assert.deepEqual(await queueOf(reader), [second, first]);
  });
});
