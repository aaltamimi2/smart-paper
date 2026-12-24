// One paper on two devices, with windows left open, weak signals and stray touches. Whatever happens, the
// newest place is either where the paper is or one tap away.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { wordNumber } from './support/screen.js';

/** Listens for a moment from the start of a passage, and answers where it was paused */
async function listenFrom(screen, passage, ms = 1500) {
  await screen.tapSentence(passage);
  await screen.wait(ms);
  await screen.pause();
  return screen.spot();
}

const isAt = (screen, spot) => until(async () => (await screen.spot()).passage === spot.passage, `the paper is at passage ${spot.passage}`);
const isNear = async (screen, spot, message) => {
  const ahead = wordNumber(await screen.spot()) - wordNumber(spot);
  assert(ahead >= 0 && ahead <= 12, `${message}: ${ahead} words after the newest spot`);
};
/** Answers only after `ms`, as with a weak signal */
const slowDown = (device, ms) =>
  device.context.route('**/api/papers/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => {});
  });

browserTests('Reading here and there', () => {
  browserTest('Play in a window that was left open goes on from the newest spot', async (reader) => {
    const paper = await reader.addPaper();
    const computer = await (await reader.device({ desktop: true })).open(paper);
    const first = await listenFrom(computer, 8);
    await reader.waitUntilSaved(paper, first);
    const phone = await (await reader.device()).open(paper);
    const second = await listenFrom(phone, 40);
    await phone.button('Stay here').click();
    await reader.waitUntilSaved(paper, second);
    await computer.wait(6000);

    await computer.play();
    await computer.wait(2500);
    await computer.pause();
    await isNear(computer, second, 'the computer read on from its old spot');
    const third = await computer.spot();
    await reader.waitUntilSaved(paper, third);

    // A look at another window and back is enough to see it
    await phone.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await isAt(phone, third);
    await phone.wait(300);
    await phone.assertSpot(third);
    assert.equal(await phone.button('Back to where I was').count(), 0, 'nothing was lost, so there is no way back to offer');
  });

  browserTest('a paper opened from a library that was left open is at the newest spot', async (reader) => {
    const paper = await reader.addPaper();
    const page = await (await reader.device({ desktop: true })).visit('library');
    await page.locator(`[href*="${paper}"], .paper-grid, .card:not(.skeleton)`).first().waitFor();
    const phone = await (await reader.device()).open(paper);
    const spot = await listenFrom(phone, 40);
    await reader.waitUntilSaved(paper, spot);
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await page.waitForFunction(() => document.querySelector('.is-word')?.closest('[data-segment]')?.dataset.segment === '40');
  });

  browserTest('a save that failed is tried again', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    let isDown = true;
    let failures = 0;
    reader.services.refuses = (req, pathname) => isDown && req.method === 'PATCH' && pathname.endsWith('/progress') && ++failures > 0;
    const spot = await listenFrom(screen, 40);
    await until(() => failures >= 2, 'the save failed twice');
    isDown = false;
    await reader.waitUntilSaved(paper, spot);
    // And once more when the app is left, without waiting
    [isDown, failures] = [true, 0];
    const refused = [];
    screen.page.on('requestfinished', (request) => {
      if (isDown && request.method() === 'PATCH' && request.url().endsWith('/progress')) refused.push(request.postDataJSON()?.position);
    });
    const next = await listenFrom(screen, 51);
    // The page has to know, not only the server
    await until(() => refused.some((p) => p?.segmentIndex === next.passage && p.word === next.word), 'the last save failed');
    isDown = false;
    await screen.close();
    await reader.waitUntilSaved(paper, next);
  });

  browserTest('a save that fails only after the app was closed is not the last try', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    let fail;
    const closed = new Promise((resolve) => (fail = resolve));
    let isUnderWay = false;
    reader.services.refuses = (req, pathname) => {
      if (isUnderWay || req.method !== 'PATCH' || !pathname.endsWith('/progress')) return false;
      isUnderWay = true;
      return closed.then(() => true);
    };
    const spot = await listenFrom(screen, 40);
    await until(() => isUnderWay, 'the save is under way');
    await screen.wait(1800);
    await screen.close();
    fail();
    await reader.waitUntilSaved(paper, spot);
  });

  browserTest('with a weak signal, the spot of the other device stays one tap away', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    let phone = await device.open(paper);
    const first = await listenFrom(phone, 8);
    await reader.waitUntilSaved(paper, first);
    const computer = await (await reader.device({ desktop: true })).open(paper);
    const second = await listenFrom(computer, 40);
    await reader.waitUntilSaved(paper, second);

    await slowDown(device, 17_000);
    await phone.play();
    const goThere = phone.button('Go there');
    await goThere.waitFor({ timeout: 40_000 });
    assert((await phone.spot()).passage < 20, 'the phone went on where it was');
    await phone.pause();
    // The offer outlives the app
    await device.context.unroute('**/api/papers/**');
    await phone.close();
    phone = await device.open(paper);
    await phone.button('Go there').click();
    await isAt(phone, second);
    await phone.assertSpot(second);
  });

  browserTest('what was read without a signal stays one tap away', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    const phone = await device.open(paper);
    const first = await listenFrom(phone, 10);
    await reader.waitUntilSaved(paper, first);
    await device.context.setOffline(true);
    const offline = await listenFrom(phone, 30);
    const computer = await (await reader.device({ desktop: true })).open(paper);
    await computer.assertSpot(first);
    await computer.play();
    await computer.wait(1200);
    await computer.pause();
    const second = await computer.spot();
    await reader.waitUntilSaved(paper, second);

    await device.context.setOffline(false);
    await isAt(phone, second);
    await phone.button('Back to where I was').click();
    await phone.wait(300);
    await phone.assertSpot(offline);
    await reader.waitUntilSaved(paper, offline);
  });

  browserTest('the way back after a stray touch outlives the app, also on another device', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    let screen = await device.open(paper);
    const spot = await listenFrom(screen, 12);
    await screen.tapSentence(51);
    await screen.wait(1000);
    await screen.pause();
    const stray = await screen.spot();
    await reader.waitUntilSaved(paper, stray);
    const other = await (await reader.device({ desktop: true })).open(paper);
    await other.button('Back to where I was').waitFor();
    await screen.reload();
    await screen.assertSpot(stray);
    await screen.button('Back to where I was').click();
    await screen.wait(300);
    await screen.assertSpot(spot);
    await reader.waitUntilSaved(paper, spot);
    await screen.reload();
    assert.equal(await screen.button('Back to where I was').count(), 0);
  });

  browserTest('Play starts where someone who read by eye has got to', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.scrollTo(0.5);
    await screen.wait(400);
    const { block } = await screen.pageTop();
    await screen.play();
    await screen.wait(1200);
    const { passage } = await screen.spot();
    const top = Number(block.replace('seg_', ''));
    assert(passage >= top && passage <= top + 2, `the voice began at ${passage}, the page was at ${top}`);
    await screen.pause();
    await screen.button('Start from the beginning').click();
    await isAt(screen, { passage: 0 });
  });

  browserTest('only one tab speaks', async (reader) => {
    const paper = await reader.addPaper();
    const other = await reader.addPaper();
    const device = await reader.device({ desktop: true });
    const [one, two] = [await device.open(paper), await device.open(other)];
    await one.tapSentence(6);
    await one.wait(800);
    await two.tapSentence(9);
    await two.wait(800);
    assert.deepEqual([await one.isPlaying(), await two.isPlaying()], [false, true]);
  });

  browserTest('a library that can’t be loaded doesn’t look empty, and comes back by itself', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    const spot = await listenFrom(await device.open(paper), 20);
    await reader.waitUntilSaved(paper, spot);
    reader.services.refuses = (req, pathname) => pathname === '/api/papers';
    const page = await device.visit('library');
    await page.getByText('Your papers couldn’t be loaded').waitFor();
    assert.equal(await page.getByText('No papers yet').count(), 0);
    await page.goto(`${new URL(page.url()).origin}/?again#/paper/${paper}/read`);
    await page.getByText('Your paper couldn’t be loaded').waitFor();
    reader.services.refuses = () => false;
    await page.waitForFunction(() => document.querySelector('.is-word')?.closest('[data-segment]')?.dataset.segment === '20');
  });
});
