// A pause stops at the word being said, and playing goes on with that very word.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { wordNumber } from './support/screen.js';

/**
 * Pauses at random moments. Answers how far the highlight ever was from the voice, and the most words that were
 * said twice or left out.
 */
async function pauseOften(reader, options, times) {
  const paper = await reader.addPaper();
  const screen = await (await reader.device(options)).open(paper);
  await screen.tapSentence(2);
  await screen.wait(800);
  let highlightOff = 0;
  for (let i = 0; i < times; i++) {
    await screen.wait(reader.random(200, 2600));
    await screen.pause();
    const spot = await screen.spot();
    const last = (await screen.said(spot)).at(-1);
    await screen.wait(reader.random(50, 900));
    await screen.assertSpot(spot, 'the highlight moved while it was paused');
    if (spot.word >= 0) highlightOff = Math.max(highlightOff, Math.abs(last - wordNumber(spot)));
    if (i % 4 === 3) {
      await screen.changeSpeed();
      await screen.assertSpot(spot, 'a change of speed moved the highlight');
    }
    const first = await screen.firstWordAfter(() => screen.play(), spot);
    if (spot.word >= 0) assert.equal(first, wordNumber(spot), `pause ${i + 1}, in passage ${spot.passage} at word ${spot.word}, went on elsewhere`);
  }
  const all = await screen.said({ passage: 2, word: 0 });
  const steps = all.slice(1).map((word, i) => word - all[i]);
  return { highlightOff, saidTwice: Math.max(0, ...steps.map((s) => 1 - s)), leftOut: Math.max(0, ...steps.map((s) => s - 1)) };
}

browserTests('Pausing', () => {
  for (const desktop of [false, true]) {
    for (const round of [1, 2, 3, 4]) {
      browserTest(`the device's voice on a ${desktop ? 'computer' : 'phone'}, round ${round}`, async (reader) => {
        const { highlightOff, saidTwice, leftOut } = await pauseOften(reader, { desktop }, 10);
        // Between two sentences the highlight is already on the next one
        assert(highlightOff <= 1, `the highlight was ${highlightOff} words from the voice`);
        // The word it was in is said again
        assert(saidTwice <= 1, `${saidTwice} words were said twice`);
        assert.equal(leftOut, 0, 'words were left out');
      });
    }
  }

  for (const round of [1, 2, 3]) {
    browserTest(`a voice that does not say which word it is at, round ${round}`, async (reader) => {
      const off = await pauseOften(reader, { desktop: true, reportsWords: false, slower: 1.25 }, 10);
      // The place can only be judged by the time that has passed
      for (const [what, words] of Object.entries(off)) assert(words <= 7, `${what}: ${words} words`);
    });
  }

  for (const round of [1, 2]) browserTest(`the recorded voice, round ${round}`, async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(2);
    await until(async () => (await screen.sound()).time > 0, 'the recording plays');
    for (let i = 0; i < 13; i++) {
      await screen.wait(reader.random(150, 1500));
      await screen.pause();
      await screen.wait(60);
      const spot = await screen.spot();
      const { time, file, voice } = await screen.sound();
      assert.equal(voice, 'Studio voice');
      await screen.wait(reader.random(50, 600));
      await screen.assertSpot(spot, 'the highlight moved while it was paused');
      assert.equal((await screen.sound()).time, time, 'the sound moved while it was paused');
      if (i % 5 === 2) await screen.changeSpeed();
      await screen.play();
      const next = await screen.sound();
      if (next.file === file) {
        assert(next.time >= time && next.time - time < 1.2, `the sound went from ${time} to ${next.time}`);
      } else {
        // Paused in the silence after a passage, when the next one was recorded too late to be in the same file
        const now = await screen.spot();
        const ahead = wordNumber(now) - wordNumber(spot);
        assert(now.passage === spot.passage + 1 && ahead >= 1 && ahead <= 4, `the next recording began ${ahead} words after the spot`);
      }
    }
  });

  browserTest('the recorded voice, and going on where its sound takes long to arrive', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(2);
    await until(async () => (await screen.sound()).time > 0, 'the recording plays');
    await screen.wait(reader.random(1500, 4000));
    await screen.pause();
    await screen.wait(100);
    const spot = await screen.spot();
    await reader.waitUntilSaved(paper, spot);

    reader.services.studioDelay = 2500;
    reader.forgetRecordings(paper);
    const other = await (await reader.device()).open(paper);
    await other.assertSpot(spot, 'opened on another device');
    await other.play();
    await other.wait(900);
    await other.assertSpot(spot, 'while the sound is prepared');
    const began = await until(async () => {
      const isSounding = await other.page.evaluate(() => {
        const sound = window.testAudio;
        // A silent loop holds the place of the sound until it is there
        return sound && !sound.loop && !sound.paused && sound.currentTime > 0;
      });
      return isSounding && other.spot();
    }, 'the sound begins');
    const ahead = wordNumber(began) - wordNumber(spot);
    assert(ahead >= 0 && ahead <= 4, `the sound began ${ahead} words after the spot`);
  });

  browserTest('a tap on the paused sentence', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(15);
    for (let i = 0; i < 8; i++) {
      await screen.wait(reader.random(900, 2500));
      await screen.pause();
      const spot = await screen.spot();
      if (spot.word < 0) {
        await screen.play();
        continue;
      }
      const first = await screen.firstWordAfter(() => screen.page.evaluate(() => document.querySelector('.is-word').click()), spot);
      assert.equal(first, wordNumber(spot), 'went on somewhere else');
    }
  });

  browserTest('a voice that breaks down', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(15);
    await screen.wait(2200);
    await screen.page.evaluate(() => (window.testVoiceFailures = 5));
    await screen.waitUntilStopped();
    assert.match(await screen.page.locator('.transport-notice').innerText(), /device voice stopped/);
    await screen.page.evaluate(() => (window.testVoiceFailures = 0));
    const before = await screen.wordsSaid();
    await screen.play();
    await until(async () => (await screen.wordsSaid()) > before + 2, 'the voice reads again');
    const all = await screen.said({ passage: 15, word: 0 });
    for (const [i, word] of all.entries()) assert(i === 0 || word - all[i - 1] <= 1, 'words were left out');
  });
});
