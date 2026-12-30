// Listening costs next to nothing between two words. Work at every frame makes a phone warm and drains it.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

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
      // The line under the paper gets its true length as the recordings of the next passages arrive
      let length;
      await until(async () => {
        const before = length;
        length = await screen.page.locator('[aria-valuemax][aria-valuetext]').first().getAttribute('aria-valuemax');
        await screen.wait(700);
        return length === before;
      }, 'the length of the paper is known');
      const { words, frames, changes } = await count(screen, 4000);
      assert(words >= 6, `only ${words} words were marked`);
      assert(frames <= words, `${frames} frames were asked for in ${words} words`);
      // A word gives and takes a class. The clock, its line and what they tell a screen reader change once a second.
      assert(changes <= words * 6 + 40, `${changes} changes to the page in ${words} words`);
    });
  }

  // It goes to Bluetooth headphones too, and some of them stutter with it
  browserTest('the lock screen is told only what its own clock can’t know', async (reader) => {
    reader.services.studio = true;
    const screen = await (await reader.device({ settings: { playbackRate: 2 } })).open(await reader.addPaper());
    const { page } = screen;
    await screen.tapSentence(2);
    await until(async () => (await screen.spot()).word > 1, 'the voice reads');
    // The first file has one passage, and the next one has all that arrived meanwhile
    await until(async () => (await screen.spot()).passage > 3, 'the voice is past the first files', 60_000);
    await page.evaluate(() => {
      const { mediaSession } = navigator;
      const told = (window.told = { places: 0, names: 0, files: 0 });
      const tell = mediaSession.setPositionState.bind(mediaSession);
      mediaSession.setPositionState = (place) => (told.places++, tell(place));
      const { get, set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(mediaSession), 'metadata');
      Object.defineProperty(mediaSession, 'metadata', { get: () => get.call(mediaSession), set: (about) => (told.names++, set.call(mediaSession, about)) });
      document.querySelector('audio').addEventListener('playing', () => told.files++);
    });
    const { passage } = await screen.spot();
    await screen.wait(6000);
    await until(async () => (await screen.spot()).passage > passage, 'another passage begins', 60_000);
    const { places, names, files } = await page.evaluate(() => window.told);
    // Once more with each new file, and when the length has changed enough
    assert(places <= files + 2, `the place was told ${places} times, with ${files} new files`);
    assert(names <= files + 1, `the name was told ${names} times, with ${files} new files`);
    await screen.pause();
    assert.equal(await page.evaluate(() => navigator.mediaSession.playbackState), 'paused');
  });

  browserTest('the right word is lit as soon as the app is back on the screen', async (reader) => {
    const device = await reader.device({ reportsWords: false, settings: { playbackRate: 0.5 } });
    const screen = await device.open(await reader.addPaper());
    await screen.tapSentence(2);
    await until(async () => (await screen.spot()).word >= 1, 'the voice reads');
    await screen.hide(true);
    const { word } = await screen.spot();
    await screen.wait(2000);
    // Looked at in the same moment, before a timer comes round
    const now = await screen.page.evaluate(async () => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve));
      return Number(document.querySelector('.is-word').dataset.w);
    });
    assert(now > word, `still at word ${now}`);
  });

  browserTest('a word is lit when it is due on a slow phone, with a voice that does not say which one it is at', async (reader) => {
    const screen = await (await reader.device({ reportsWords: false })).open(await reader.addPaper());
    await screen.page.evaluate(() => {
      // A timer can end a moment early, and what comes between two looks at the clock takes time
      const { setTimeout, speechSynthesis } = window;
      const now = performance.now.bind(performance);
      window.setTimeout = (fn, ms, ...more) => setTimeout(fn, ms > 20 ? ms - 5.5 : ms, ...more);
      performance.now = () => {
        const time = now();
        while (now() < time + 4);
        return time;
      };
      const { speak } = speechSynthesis;
      speechSynthesis.speak = (utterance) => {
        const { onstart } = utterance;
        utterance.onstart = (e) => {
          window.testLit = [now()];
          onstart(e);
        };
        speak(utterance);
      };
      new MutationObserver((list) => {
        const word = list.map(({ target }) => target).find((el) => el.classList?.contains('is-word'));
        if (word) window.testLit?.push(now());
      }).observe(document.querySelector('.rd-page'), { subtree: true, attributes: true });
    });
    const late = [];
    for (const passage of [2, 3, 4]) {
      await screen.tapSentence(passage);
      await screen.page.waitForFunction(() => window.testLit?.length > 6);
      late.push(
        await screen.page.evaluate(() => {
          const lit = window.testLit;
          window.testLit = null;
          return lit[1] - lit[0] - (lit[6] - lit[1]) / 5;
        })
      );
    }
    // A busy machine can hold up one of them
    assert(Math.min(...late) < 80, `the second word came late by ${late.map(Math.round).join(', ')} ms`);
  });

  browserTest('a formula that is wider than its line on a phone is not cut off there', async (reader) => {
    const wide = (id) => {
      const paper = longPaper(id);
      const segments = paper.segments.map((s, i) => (i === 1 ? { ...s, displayText: `Here $\\mathrm{${'m'.repeat(60)}}$ is wide.`, spokenText: 'Here it is wide.' } : s));
      return { ...paper, segments };
    };
    const id = await reader.addPaper(wide);
    const { page } = await (await reader.device()).open(id);
    const seen = await page.evaluate(() => {
      const formula = document.querySelector('.rd-run[data-segment="1"] .katex-html .base');
      const { top, bottom } = formula.getBoundingClientRect();
      return [16, 9, 2].filter((px) => formula.contains(document.elementFromPoint(innerWidth - px, (top + bottom) / 2)));
    });
    assert.deepEqual(seen, [16, 9, 2], 'it should go on up to the edge of the screen');
  });
});
