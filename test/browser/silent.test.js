// An iPhone on silent mutes the device's voice, but not a page that is playing an audio file.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const words = (screen) => screen.wordsSaid();
const isSilenceOn = (screen) => screen.page.evaluate(() => Boolean(window.testAudio && !window.testAudio.paused && window.testAudio.loop));

browserTests('An iPhone on silent', () => {
  browserTest('the voice is heard, also after a pause and in the next passages', async (reader) => {
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    await screen.play();
    await until(async () => (await words(screen)) > 12, 'the voice is heard');
    await screen.pause();
    assert(!(await isSilenceOn(screen)), 'something still plays after a pause');
    const spot = await screen.spot();
    const before = await words(screen);
    await screen.wait(600);
    assert.equal(await words(screen), before);
    await screen.play();
    await until(async () => (await words(screen)) > before + 5, 'the voice goes on');
    assert((await screen.spot()).passage >= spot.passage);
    // The phone stops the file, for example because the voice starts
    await screen.page.evaluate(() => window.testAudio.pause());
    const then = await words(screen);
    await until(async () => (await words(screen)) > then + 5, 'the voice is heard again from the next sentence');
    assert(await screen.isPlaying());
  });

  browserTest('the voice takes over when recorded audio fails after the tap', async (reader) => {
    reader.services.studio = true;
    reader.services.studioRefuses = true;
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    await screen.play();
    await until(async () => (await words(screen)) > 5, 'the voice is heard');
    assert.match(await screen.page.locator('.transport-notice').innerText(), /device voice is reading instead/);
  });

  browserTest('the place stays when the phone ignores the voice', async (reader) => {
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    const start = await screen.spot();
    // Not a tap, as when a page starts by itself
    await screen.page.evaluate(() => (window.speechSynthesis.speak = () => {}));
    await screen.play();
    await screen.waitUntilStopped();
    const spot = await screen.spot();
    assert(spot.passage <= Math.max(0, start.passage) && spot.word <= 0, 'the place moved on');
    assert.match(await screen.page.locator('.transport-notice').innerText(), /Tap play to start the voice/);
  });

  browserTest('Listen in the library starts the voice', async (reader) => {
    const paper = await reader.addPaper(shortPaper);
    const page = await (await reader.device({ onSilent: true })).visit('library');
    await page.locator('.paper-tile, .paper-card').first().getByRole('button', { name: /^(Listen|Play)/ }).click();
    await until(() => page.evaluate(() => window.testSaid.length > 5), 'the voice is heard');
    assert.equal((await reader.api('papers')).papers[0].id, paper);
  });

  browserTest('a first tap that the phone ignored is made up for by the next one', async (reader) => {
    const screen = await (await reader.device({ onSilent: true })).open(await reader.addPaper());
    await screen.page.evaluate(() => {
      window.realSpeak = window.speechSynthesis.speak;
      window.speechSynthesis.speak = () => {};
    });
    await screen.play();
    await screen.waitUntilStopped();
    await screen.page.evaluate(() => (window.speechSynthesis.speak = window.realSpeak));
    await screen.play();
    await until(async () => (await words(screen)) > 5, 'the voice is heard');
  });

  browserTest('a heading of one word is read once, and the voice stays audible after it', async (reader) => {
    const withHeading = (id) => {
      const paper = shortPaper(id);
      Object.assign(paper.segments[0], { type: 'heading', displayText: 'Abstract', spokenText: 'Abstract.' });
      return paper;
    };
    const screen = await (await reader.device({ onSilent: true, slower: 0.8 })).open(await reader.addPaper(withHeading));
    await screen.play();
    await until(async () => (await words(screen)) > 8, 'the voice goes on');
    const said = await screen.page.evaluate(() => window.testSaid.map((s) => s.text));
    assert.equal(said.filter((text) => text === 'Abstract.').length, 1);
    assert.equal(await screen.page.getByText('keeps cutting off').count(), 0);
  });
});
