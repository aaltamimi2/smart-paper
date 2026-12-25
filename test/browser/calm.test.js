// Listening costs next to nothing between two words. Work at every frame makes a phone warm and drains it.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

/** What the page does while the voice says some words */
function count(screen, ms) {
  return screen.page.evaluate(async (ms) => {
    const found = { words: 0, frames: 0, changes: 0 };
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (fn) => (found.frames++, requestAnimationFrame(fn));
    const watcher = new MutationObserver((list) => {
      found.changes += list.length;
      found.words += list.filter(({ target }) => target.classList?.contains('is-word')).length;
    });
    watcher.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    await new Promise((resolve) => setTimeout(resolve, ms));
    watcher.disconnect();
    window.requestAnimationFrame = requestAnimationFrame;
    return found;
  }, ms);
}

browserTests('While the voice reads', () => {
  for (const voice of ['device', 'studio']) {
    browserTest(`the page changes with the words and the clock only, with the ${voice} voice`, async (reader) => {
      reader.services.studio = voice === 'studio';
      const screen = await (await reader.device()).open(await reader.addPaper());
      await screen.tapSentence(2);
      await until(async () => (await screen.spot()).word > 1, 'the voice reads');
      const { words, frames, changes } = await count(screen, 4000);
      assert(words >= 6, `only ${words} words were marked`);
      assert(frames <= words, `${frames} frames were asked for in ${words} words`);
      // A word gives and takes a class. The clock, its line and what they tell a screen reader change once a second.
      assert(changes <= words * 6 + 40, `${changes} changes to the page in ${words} words`);
    });
  }
});
