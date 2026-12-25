// The buttons over the picture when the video fills a phone.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

browserTests('The buttons of the video on a phone', () => {
  browserTest('can be seen: the way back to the voice, and the part of the timeline that is still to come', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    const styleOf = (selector, name) => page.locator(selector).first().evaluate((el, name) => getComputedStyle(el)[name], name);
    await screen.tapSentence(6);
    await screen.wait(800);
    await screen.pause();
    await screen.show('Watch');
    await page.waitForSelector('.is-theater .vd-scroll');
    assert.notEqual(await styleOf('.vd-controls .timeline-rail', 'backgroundColor'), 'rgba(0, 0, 0, 0)', 'the timeline has no rail');

    const finger = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => finger.send('Input.dispatchTouchEvent', { type, touchPoints });
    for (let swipes = 0; swipes < 4; swipes += 1) {
      await touch('touchStart', { x: 180, y: 520 });
      for (let y = 510; y >= 220; y -= 10) await touch('touchMove', { x: 180, y });
      await touch('touchEnd');
      await screen.wait(200);
    }
    await page.locator('.vd-back.is-away').waitFor();
    await until(async () => (await styleOf('.vd-back.is-away', 'opacity')) === '1', 'the way back can be seen');
  });
});
