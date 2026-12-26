// The buttons over the picture when the video fills a phone.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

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

  for (const [name, viewport] of [['upright', { width: 390, height: 664 }], ['on a low one', { width: 375, height: 550 }], ['sideways', { width: 750, height: 340 }]]) {
    browserTest(`leave a tall figure and its caption free, ${name}`, async (reader) => {
      const caption = 'The model with all its layers and the way that a sentence takes through them, from the words that go in on the left to the words that come out at the top on the right, where every layer passes on what it has found to the one above it.';
      const paper = await reader.addPaper((id) => {
        const paper = longPaper(id);
        const figure = { type: 'figure', figureLabel: 'Figure 1', figureCaption: caption, assetKey: 'fig-1', displayText: caption, spokenText: `Figure 1. ${caption}` };
        return { ...paper, segments: paper.segments.map((s, i) => (i === 10 ? { ...s, ...figure } : s)) };
      });
      const device = await reader.device({ context: { viewport } });
      await (await device.visit('library')).evaluate(async (url) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 500, height: 740 });
        const paint = canvas.getContext('2d');
        paint.fillStyle = '#fff';
        paint.fillRect(0, 0, 500, 740);
        await fetch(url, { method: 'PUT', headers: { 'X-Asset-Width': 500, 'X-Asset-Height': 740 }, body: await new Promise((done) => canvas.toBlob(done)) });
      }, `/api/papers/${paper}/assets/fig-1`);
      const screen = await device.open(paper);
      const { page } = screen;
      await screen.tapSentence(3);
      await screen.wait(1500);
      await screen.show('Watch');
      await page.locator('.vd-controls [aria-label="Pause"]').waitFor();
      const line = await page.locator('.vd-controls .timeline-track').boundingBox();
      await page.mouse.click(line.x + line.width * 0.9, line.y + line.height / 2);
      await page.getByRole('button', { name: 'Back to where I was' }).waitFor();
      await page.locator('figure[data-segment="10"] .rd-run').evaluate((el) => el.click());
      await page.locator('.shows-figure').waitFor();
      const boxOf = (selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON());
      const isFree = async (what, when) => {
        const [figure, box] = [await boxOf('.vd-scene button'), await boxOf(what)];
        assert(figure.width > 100, 'the figure is there');
        const over = Math.min(Math.min(figure.right, box.right) - Math.max(figure.left, box.left), Math.min(figure.bottom, box.bottom) - Math.max(figure.top, box.top));
        assert(over <= 0, `${what} and the figure lie over each other by ${over} pixels ${when}`);
      };
      await screen.wait(1000);
      await isFree('.vd-back', 'with the buttons');
      await isFree('.vd-subtitles p', 'with the buttons');
      await page.locator('.is-idle').waitFor();
      await screen.wait(900);
      await isFree('.vd-subtitles p', 'without the buttons');
    });
  }
});
