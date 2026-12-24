// The video on a phone: it fills the window either way up, and the place in the paper is never lost.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const SIDEWAYS = { width: 750, height: 340 };

/** Drags a finger up over the middle of the screen */
async function swipeUp({ page }, distance) {
  const { width, height } = page.viewportSize();
  const finger = await page.context().newCDPSession(page);
  const touch = (type, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: width / 2, y }] });
  const from = height * 0.8;
  await touch('touchStart', from);
  for (let moved = 0; moved <= distance; moved += 10) await touch('touchMove', from - moved);
  await touch('touchEnd');
}

browserTests('The video on a phone', () => {
  browserTest('opens in the whole window at the word being read, and stays there when the phone is turned', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(6, 'last');
    await screen.wait(1200);
    await screen.pause();
    const spot = await screen.spot();
    const upright = screen.page.viewportSize();

    await screen.show('Video');
    await until(() => screen.page.locator('.is-theater .vd.on-stage').count(), 'the video fills the window');
    assert(!(await screen.page.locator('.transport-bar').isVisible()), 'the play bar lies over the video');
    for (const size of [SIDEWAYS, upright, SIDEWAYS, upright]) {
      await screen.page.setViewportSize(size);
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
    await screen.tapSentence(6);
    await screen.wait(800);
    await screen.pause();
    const spot = await screen.spot();
    await screen.show('Video');
    await screen.page.waitForSelector('.is-theater .vd-scroll');
    await screen.page.setViewportSize(SIDEWAYS);
    await screen.wait(600);

    const top = () => screen.page.evaluate(() => document.querySelector('.vd-scroll').scrollTop);
    const before = await top();
    await swipeUp(screen, 240);
    assert((await top()) > before + 150, 'the text did not follow the finger');
    await swipeUp(screen, 240);
    // A tap while the text still glides only stops it
    let last;
    await until(async () => last === (last = await top()), 'the text came to rest');
    await screen.wait(300);
    await screen.page.locator('.vd-back.is-away').tap();
    await screen.assertVisible('the way back did not lead to the voice');
    await screen.assertSpot(spot, 'looking around moved the highlight');
  });
});
