// An iPhone on silent mutes the device's voice, but not a page that is playing an audio file.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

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
});
