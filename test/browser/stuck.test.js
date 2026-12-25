// Phones can cut the voice off without telling the page. The reading must not stand still then, and must not leave
// out what was never heard.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { wordNumber } from './support/screen.js';

const START = { passage: 2, word: 0 };

/** Every word was said, one after the other. After a stall only the word that was cut off may be said again. */
async function assertNoneLeftOutOrRepeated(screen) {
  const all = await screen.said(START);
  for (const [i, word] of all.entries()) assert(i === 0 || Math.abs(word - all[i - 1]) <= 1, `after word ${all[i - 1]} came ${word}`);
}

browserTests('A voice that is cut off', () => {
  browserTest('by the silent file of the page itself', async (reader) => {
    const screen = await (await reader.device({ onSilent: true, clashes: true })).open(await reader.addPaper());
    await screen.tapSentence(START.passage);
    // Twenty words take seven seconds. The first ones get longer: a busy machine is slow to start, and one cut is made good in three.
    for (let words = 20; words <= 80; words += 20) await until(async () => (await screen.wordsSaid()) > words, `${words} words are said`, words === 20 ? 15_000 : 9000);
    assert(await screen.isPlaying());
    await assertNoneLeftOutOrRepeated(screen);
  });

  browserTest('goes on from the word it had reached', async (reader) => {
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    await screen.page.evaluate(() => Object.assign(window, { testCutAt: 4, testCuts: 1 }));
    await screen.tapSentence(START.passage);
    await until(async () => (await screen.wordsSaid()) === 4, 'the voice is cut off');
    await screen.wait(1500);
    const { word } = await screen.spot();
    assert(word >= 2 && word <= 4, `the highlight went on to word ${word} without the voice`);
    await until(async () => (await screen.wordsSaid()) > 30, 'the voice goes on', 15_000);
    await assertNoneLeftOutOrRepeated(screen);
  });

  browserTest('is not stuck forever on one sentence', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.page.evaluate(() => Object.assign(window, { testCutAt: 0, testCuts: 3 }));
    await screen.tapSentence(START.passage);
    await until(async () => (await screen.wordsSaid()) > 20, 'the voice goes on after the sentence', 20_000);
    assert(await screen.isPlaying());
  });

  browserTest('and does not come back: the player says so and keeps the place', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(START.passage);
    await until(async () => (await screen.wordsSaid()) > 6, 'the voice reads');
    await screen.page.evaluate(() => (window.testSilent = true));
    const last = (await screen.said(START)).at(-1);
    await screen.waitUntilStopped(30_000);
    assert(Math.abs(wordNumber(await screen.spot()) - last) <= 1, 'the place moved');
    assert.match(await screen.page.locator('.transport-notice').innerText(), /Tap play/);
    await screen.page.evaluate(() => (window.testSilent = false));
    const first = await screen.firstWordAfter(() => screen.play(), START);
    assert(Math.abs(first - last) <= 1, 'went on elsewhere');
  });

  browserTest('by a tap on another sentence, again and again', async (reader) => {
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    for (const passage of [2, 4, 7, 11]) {
      const first = await screen.firstWordAfter(() => screen.tapSentence(passage), { passage, word: 0 });
      assert.equal(first, wordNumber({ passage, word: 0 }));
      await screen.wait(1300);
      const spot = await screen.spot();
      assert(spot.passage === passage && spot.word >= 1, `the highlight stayed at word ${spot.word} of passage ${spot.passage}`);
    }
  });

  browserTest('or recorded audio that stops is started again at the same place', async (reader) => {
    reader.services.studio = true;
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(START.passage);
    await until(() => screen.page.evaluate(() => !window.testAudio?.loop && window.testAudio?.currentTime > 3), 'the sound plays', 20_000);
    await screen.page.evaluate(() => {
      const audio = window.testAudio;
      const at = audio.currentTime;
      const file = audio.src;
      // Its time stands still until it gets a file again, and then it goes where the app sends it
      let wanted;
      Object.defineProperty(audio, 'currentTime', { configurable: true, get: () => at, set: (time) => (wanted = time) });
      const timer = setInterval(() => {
        if (audio.src === file) return;
        clearInterval(timer);
        delete audio.currentTime;
        if (wanted !== undefined) audio.currentTime = wanted;
        window.testStartedAgain = true;
      }, 5);
    });
    const stood = await screen.spot();
    await until(() => screen.page.evaluate(() => window.testStartedAgain), 'the file is given again');
    await until(() => screen.page.evaluate(() => !window.testAudio.loop && !window.testAudio.paused && window.testAudio.currentTime > 0), 'the sound goes on');
    await screen.wait(300);
    const ahead = wordNumber(await screen.spot()) - wordNumber(stood);
    assert(ahead >= 0 && ahead <= 4, `it went on ${ahead} words after the place`);
    assert(await screen.isPlaying());
  });

  browserTest('or recorded audio that never comes: the device voice reads instead', async (reader) => {
    reader.services.studio = true;
    reader.services.studioDelay = 60_000;
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(START.passage);
    await until(async () => (await screen.wordsSaid()) > 5, 'the voice is heard', 30_000);
    assert.match(await screen.page.locator('.transport-notice').innerText(), /taking too long/);
  });
});
