// The video on a phone: it fills the window either way up, and the place in the paper is never lost.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { Screen, wordNumber } from './support/screen.js';

const SIDEWAYS = { width: 750, height: 340 };

/** Drags a finger up over the middle of the screen. It rests before it lifts: a tap while the page glides on only stops it. */
async function swipeUp(screen, distance) {
  const { page } = screen;
  const { width, height } = page.viewportSize();
  const finger = await page.context().newCDPSession(page);
  const touch = (type, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: width / 2, y }] });
  const from = height * 0.8;
  await touch('touchStart', from);
  for (let moved = 0; moved <= distance; moved += 10) await touch('touchMove', from - moved);
  await screen.wait(200);
  await touch('touchMove', from - distance);
  await touch('touchEnd');
}

browserTests('The video on a phone', () => {
  browserTest('is what a paper left in it opens in, and no other paper', async (reader) => {
    const [paper, other] = [await reader.addPaper(), await reader.addPaper()];
    const device = await reader.device();
    const screen = await device.open(paper);
    const spot = await screen.listenFrom(6, 1200, 'last');
    await screen.show('Watch');
    await screen.page.close();

    const again = await device.visit(`paper/${paper}`);
    await again.getByRole('button', { name: 'Read', exact: true }).tap();
    await again.locator('.is-theater .vd.on-stage').waitFor();
    await again.close();
    const reopened = new Screen(await device.visit(`paper/${paper}/read`), device);
    await reopened.page.locator('.is-theater .vd.on-stage').waitFor();
    await reopened.assertSpot(spot, 'the place was lost');

    await reopened.show('Read');
    await reopened.reload();
    assert.equal(await reopened.page.locator('.vd').count(), 0, 'it was left in Read');
    const next = await device.open(other);
    assert.equal(await next.page.locator('.vd').count(), 0, 'the other paper opened in Watch');
  });

  browserTest('opens in the whole window at the word being read, and stays there when the phone is turned', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    const spot = await screen.listenFrom(6, 1200, 'last');
    const upright = screen.page.viewportSize();

    await screen.show('Watch');
    await until(() => screen.page.locator('.is-theater .vd.on-stage').count(), 'the video fills the window');
    for (const size of [SIDEWAYS, upright, SIDEWAYS, upright]) {
      await screen.page.setViewportSize(size);
      assert(!(await screen.page.locator('.transport-bar').isVisible()), 'the play bar lies over the video');
      await screen.assertSpot(spot, 'a turn moved the highlight');
      await screen.assertVisible('a turn took the page away from the voice');
    }

    await screen.show('Read');
    await until(async () => !(await screen.page.locator('.vd').count()), 'the text is back');
    await screen.assertSpot(spot, 'leaving the video moved the highlight');
    await screen.assertVisible('leaving the video took the page away from the voice');
    assert.equal(await screen.page.locator('.is-theater').count(), 0);
  });

  browserTest('the first swipe moves the text, and one tap leads back', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    const spot = await screen.listenFrom(6, 800);
    await screen.show('Watch');
    await screen.page.waitForSelector('.is-theater .vd-scroll');
    await screen.page.setViewportSize(SIDEWAYS);
    await screen.wait(600);

    const top = () => screen.page.evaluate(() => document.querySelector('.vd-scroll').scrollTop);
    const before = await top();
    await swipeUp(screen, 240);
    assert((await top()) > before + 150, 'the text did not follow the finger');
    await swipeUp(screen, 240);
    await screen.page.locator('.vd-back.is-away').tap();
    await screen.assertVisible('the way back did not lead to the voice');
    await screen.assertSpot(spot, 'looking around moved the highlight');
  });

  browserTest('the menu fits on the screen, and leads to the contents beside the text', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    const { page } = screen;
    await screen.show('Watch');
    await page.waitForSelector('.is-theater .vd-scroll');
    await screen.button('Watch options').tap();
    const menu = page.locator('.rd-look-menu');
    const { x, width } = await menu.boundingBox();
    assert(x >= 0 && x + width <= page.viewportSize().width, `the menu goes from ${x} to ${x + width}`);
    await menu.getByRole('button', { name: 'Contents and notes' }).tap();
    await page.waitForSelector('.companion-panel');
    assert.equal(await page.locator('.is-theater').count(), 0);
    assert.equal(await menu.count(), 0, 'the menu lies over the contents');

    // Closed or used, they lead back to the video
    await page.locator('.companion-panel [aria-label="Close panel"]').tap();
    await page.waitForSelector('.is-theater .vd-scroll');
    await screen.button('Watch options').tap();
    await menu.getByRole('button', { name: 'Contents and notes' }).tap();
    await page.locator('.companion-panel li button').nth(3).tap();
    await page.waitForSelector('.is-theater .vd-scroll');
    assert(await screen.isPlaying(), 'the section that was picked does not play');
  });

  browserTest('a tap on the text pauses it and shows the buttons, and the next one goes on from the same word', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    const { page } = screen;
    await screen.show('Watch');
    await page.waitForSelector('.is-theater .vd-scroll');
    await screen.tapSentence(6);
    await until(async () => (await screen.isPlaying()) && (await screen.spot()).passage === 6, 'it reads');
    await until(() => page.locator('.is-idle').count(), 'the buttons go by themselves');
    const tapText = async () => {
      const { x, y, width, height } = await page.locator('.vd-scroll').boundingBox();
      await page.touchscreen.tap(x + width / 2, y + height * 0.6);
      await screen.wait(250);
    };
    await tapText();
    assert(!(await screen.isPlaying()), 'the tap does not pause');
    assert(!(await page.locator('.is-idle').count()), 'the buttons stay away');
    const spot = await screen.spot();
    const first = await screen.firstWordAfter(tapText, spot);
    assert.equal(first, wordNumber(spot), 'went on somewhere else');
    assert(await screen.isPlaying(), 'the second tap does not play');

    // A reader who has scrolled picks the sentence to go on from
    await tapText();
    await swipeUp(screen, 200);
    await screen.wait(400);
    const picked = await page.evaluate(() => {
      const { left, width, top, height } = document.querySelector('.vd-scroll').getBoundingClientRect();
      const sentence = [...document.querySelectorAll('.vd-scroll .rd-sentence')].find((s) => s.getClientRects()[0].top > top + height * 0.55);
      const line = sentence.getClientRects()[0];
      return { passage: Number(sentence.closest('[data-segment]').dataset.segment), x: Math.min(line.left + 12, left + width - 5), y: line.top + line.height / 2 };
    });
    await page.touchscreen.tap(picked.x, picked.y);
    await until(async () => (await screen.isPlaying()) && (await screen.spot()).passage === picked.passage, 'it plays from the sentence that was tapped');
  });

  browserTest('sideways, the whole menu can be reached', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    await screen.show('Watch');
    await page.waitForSelector('.is-theater .vd-scroll');
    await page.setViewportSize(SIDEWAYS);
    await screen.button('Watch options').tap();
    const last = page.locator('.rd-look-menu button').last();
    await last.scrollIntoViewIfNeeded();
    for (const what of [last, page.locator('.rd-look-menu')]) {
      const { y, height } = await what.boundingBox();
      assert(y >= 0 && y + height <= SIDEWAYS.height, `it goes from ${y} to ${y + height} of ${SIDEWAYS.height}`);
    }
  });

  browserTest('the menu changes the speed and opens the queue', async (reader) => {
    const [paper, next] = [await reader.addPaper(), await reader.addPaper()];
    await reader.api('queue', { method: 'PUT', body: { paperIds: [next] } });
    const screen = await (await reader.device()).open(paper);
    const { page } = screen;
    await screen.show('Watch');
    await page.waitForSelector('.is-theater .vd-scroll');
    await screen.button('Watch options').tap();
    await screen.button('1.25 times').tap();
    await screen.button('Faster').tap();
    await page.locator('.speed output', { hasText: '1.3x' }).waitFor();
    await page.getByRole('button', { name: 'Queue 1 waiting' }).tap();
    await page.locator('dialog[open]').getByRole('heading', { name: 'Queue' }).waitFor();
  });
});
