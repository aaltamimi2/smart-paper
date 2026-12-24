// The speed of the voice: small steps, the usual speeds, and never a lost place.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const SCREENS = {
  'a phone': {},
  'a small phone': { context: { viewport: { width: 320, height: 568 } } },
  'a phone held sideways': { context: { viewport: { width: 750, height: 340 } } },
  'a tablet': { context: { viewport: { width: 820, height: 1100 } } },
  'a computer': { desktop: true, context: { viewport: { width: 1440, height: 900 } } },
};

const shown = (screen) => screen.page.locator('.transport-speed').textContent();

browserTests('The speed', () => {
  for (const [name, options] of Object.entries(SCREENS)) {
    browserTest(`goes to 1.35 on ${name}, with every button on the screen`, async (reader) => {
      const screen = await (await reader.device(options)).open(await reader.addPaper());
      const { page } = screen;
      const { width, height } = page.viewportSize();
      const close = page.getByRole('button', { name: 'Close panel' });
      if (await close.count()) await close.click();
      await page.click('.transport-speed');
      for (const button of await page.locator('.speed button').all()) {
        const box = await button.boundingBox();
        assert(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `off the screen: ${JSON.stringify(box)}`);
        assert(box.width >= 36 && box.height >= 44, `hard to hit: ${JSON.stringify(box)}`);
      }
      const [box, timeline] = await Promise.all(['.speed', '.timeline-rail'].map((part) => page.locator(part).boundingBox()));
      assert(box.y + box.height <= timeline.y, 'it lies over the timeline');
      await screen.button('1.25 times').click();
      await screen.button('Faster').click();
      await screen.button('Faster').click();
      assert.equal(await shown(screen), '1.35x');
      await screen.button('Slower').click();
      assert.equal(await shown(screen), '1.3x');
      await page.mouse.click(width / 2, 100);
      assert.equal(await page.locator('.speed').count(), 0, 'it stayed open');
    });
  }

  browserTest('is heard at once in a recording, and kept after a reload', async (reader) => {
    reader.services.studio = true;
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(2);
    await until(async () => (await screen.sound()).time > 0, 'the recording plays');
    for (let i = 0; i < 7; i++) await screen.changeSpeed();
    assert.equal(await screen.page.evaluate(() => window.testAudio.playbackRate), 1.35);
    assert(await screen.isPlaying());
    await screen.reload();
    assert.equal(await shown(screen), '1.35x');
  });

  browserTest("quick taps don't move the device's voice", async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(4);
    await screen.wait(1500);
    for (let i = 0; i < 14; i++) await screen.changeSpeed();
    await screen.wait(2500);
    assert.equal(await shown(screen), '1.7x');
    assert(await screen.isPlaying());
    const all = await screen.said({ passage: 4, word: 0 });
    assert(all.at(-1) - all[0] > 5, 'the voice stopped');
    for (const [i, word] of all.entries()) assert(i === 0 || [0, 1].includes(word - all[i - 1]), 'the voice moved');
  });

  browserTest('ends at the slowest and the fastest', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.page.click('.transport-speed');
    await screen.button('2 times').click();
    assert(await screen.button('Faster').isDisabled());
    await screen.button('0.85 times').click();
    for (let i = 0; i < 7; i++) await screen.button('Slower').click();
    assert.equal(await shown(screen), '0.5x');
    assert(await screen.button('Slower').isDisabled());
  });
});
