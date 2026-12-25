// The reading spot is never lost: not by a pause, a reload, another device, another view or a week away.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { LAST } from './support/paper.js';
import { Screen, wordNumber } from './support/screen.js';

/** Long enough for anything the app sends when it is left */
const SETTLE_MS = 1800;

browserTests('Coming back to a paper', () => {
  for (const desktop of [false, true]) {
    for (const round of [1, 2]) browserTest(`after a reload or a week later, on a ${desktop ? 'computer' : 'phone'}, round ${round}`, async (reader) => {
      const paper = await reader.addPaper();
      const device = await reader.device({ desktop });
      let screen = await device.open(paper);
      await screen.tapSentence(30);
      for (let i = 0; i < 3; i++) {
        await screen.wait(reader.random(700, 2500));
        await screen.pause();
        const spot = await screen.spot();
        await screen.reload();
        await screen.assertSpot(spot, 'after a reload');
        await screen.assertVisible('off the screen after a reload');
        await reader.waitUntilSaved(paper, spot);
        await screen.close();

        const elsewhere = await reader.device({ desktop: i % 2 === 1, aWeekLater: true });
        const later = await elsewhere.open(paper);
        await later.assertSpot(spot, 'a week later on a new device');
        await later.assertVisible('off the screen a week later');
        await elsewhere.context.close();

        screen = await device.open(paper);
        await screen.assertSpot(spot, 'back on the first device');
        const first = await screen.firstWordAfter(() => screen.play(), spot);
        if (spot.word >= 0) assert.equal(first, wordNumber(spot), 'the voice went on somewhere else');
      }
    });
  }

  for (const round of [1, 2]) browserTest(`when it closed without warning, round ${round}`, async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    let screen = await device.open(paper);
    await screen.tapSentence(20);
    for (let i = 0; i < 3; i++) {
      await screen.wait(reader.random(2500, 5000));
      const last = (await screen.said({ passage: 20, word: 0 })).at(-1);
      if (i % 2 === 0) {
        // The phone ends the app, so nothing in it runs any more
        const devtools = await device.context.newCDPSession(screen.page);
        devtools.send('Page.crash').catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await screen.close().catch(() => {});
      screen = await device.open(paper);
      const spot = await screen.spot();
      assert(spot.passage >= 20, `came back at passage ${spot.passage}`);
      const lost = spot.word < 0 ? 0 : last - wordNumber(spot);
      assert(lost >= -1 && lost <= 6, `came back ${lost} words before the last one said`);
      await screen.play();
    }
  });

  browserTest('after switching to another app', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(11);
    await screen.wait(3100);
    // Freeze the voice first, so the word on the screen is the word that was saved
    await screen.page.evaluate(() => (window.testSilent = true));
    await screen.hide(true);
    const spot = await screen.spot();
    await reader.waitUntilSaved(paper, spot);
    await screen.wait(9000);
    const first = await screen.firstWordAfter(async () => {
      await screen.page.evaluate(() => (window.testSilent = false));
      await screen.hide(false);
    }, spot);
    assert(Math.abs(first - wordNumber(spot)) <= 1, `went on at word ${first}, was at ${wordNumber(spot)}`);
  });

  browserTest('when there was no signal', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device();
    let isOffline = true;
    await device.context.route('**/progress', (route) => (isOffline ? route.abort() : route.continue()));
    let screen = await device.open(paper);
    await screen.tapSentence(25);
    await screen.wait(3000);
    await screen.pause();
    const spot = await screen.spot();
    await screen.wait(SETTLE_MS);
    assert.equal(reader.savedSpot(paper).spot, null);
    await screen.close();
    isOffline = false;
    screen = await device.open(paper);
    await screen.assertSpot(spot);
    await reader.waitUntilSaved(paper, spot);
  });

  browserTest('from the Listen button, near the end and after it', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device({ settings: { playbackRate: 2 } });
    let screen = await device.open(paper);
    await screen.tapSentence(LAST - 1);
    await screen.wait(2000);
    await screen.pause();
    const spot = await screen.spot();
    await screen.page.evaluate(() => (location.hash = '#/library'));
    await screen.close();

    const page = await device.visit(`paper/${paper}`);
    await page.getByRole('button', { name: /^(listen|continue|resume|play)/i }).first().click();
    await page.waitForFunction(() => window.testSaid.length > 0);
    await page.waitForSelector('#play-pause-btn');
    screen = new Screen(page, device);
    assert.equal((await screen.said(spot))[0], wordNumber(spot), 'the Listen button went on somewhere else');

    await screen.waitUntilStopped(90_000);
    await page.goto(`${new URL(page.url()).origin}/#/paper/${paper}/read`);
    await screen.reload();
    const first = await screen.firstWordAfter(() => screen.play(), { passage: 0, word: 0 });
    assert.equal(first, 0, 'a finished paper starts over');
  });

  browserTest('on two devices, with the newest spot on both', async (reader) => {
    const paper = await reader.addPaper();
    const computer = await (await reader.device({ desktop: true })).open(paper);
    await computer.tapSentence(8);
    await computer.wait(2500);
    await computer.pause();
    const first = await computer.spot();
    await reader.waitUntilSaved(paper, first);

    const phone = await (await reader.device()).open(paper);
    await phone.assertSpot(first, 'the phone starts where the computer stopped');
    await phone.tapSentence(40);
    await phone.wait(3000);
    await phone.pause();
    const second = await phone.spot();
    await reader.waitUntilSaved(paper, second);

    const comeBackTo = async (screen) => {
      // The app looks for a newer spot when it is opened again after five seconds. After fifteen it would look without that.
      await screen.wait(6000);
      await screen.hide(true);
      await screen.hide(false);
    };
    await comeBackTo(computer);
    await until(async () => (await computer.spot()).passage === second.passage, 'the computer follows the phone');
    await computer.wait(500);
    await computer.assertSpot(second, 'the computer follows the phone');
    await computer.assertVisible('off the screen after following the phone');
    await computer.play();
    await computer.wait(2500);
    await computer.pause();
    const third = await computer.spot();
    await reader.waitUntilSaved(paper, third);

    await comeBackTo(phone);
    // Play is pressed at once, before the phone can know the newer spot
    await phone.play();
    await phone.wait(1500);
    await phone.pause();
    assert(wordNumber(await phone.spot()) >= wordNumber(third), 'play on a phone that was behind lost the newer spot');
  });

  for (const studio of [false, true]) {
    browserTest(`only looking changes nothing, with ${studio ? 'a recorded' : "the device's"} voice`, async (reader) => {
      reader.services.studio = studio;
      const paper = await reader.addPaper();
      const device = await reader.device();
      const screen = await device.open(paper);
      await screen.tapSentence(9);
      await screen.wait(1500);
      await screen.pause();
      const spot = await screen.spot();
      await reader.waitUntilSaved(paper, spot);
      await screen.close();
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      const before = { ...reader.savedSpot(paper), saves: reader.services.savedSpots };
      for (let i = 0; i < 3; i++) {
        const visit = await device.open(paper);
        await visit.wait(2200);
        await visit.assertSpot(spot);
        await visit.close();
      }
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      assert.deepEqual({ ...reader.savedSpot(paper), saves: reader.services.savedSpots }, before);
    });
  }
});
