// Moving around in a paper, and changing how it is shown, keeps the reading spot.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { browserTest, browserTests, until } from './support/app.js';
import { LAST, longPaper } from './support/paper.js';
import { wordNumber } from './support/screen.js';

const PORTRAIT = { width: 390, height: 664 };
const LANDSCAPE = { width: 844, height: 390 };

const isSamePlace = (a, b) => a.block === b.block && Math.abs(a.part - b.part) < 0.06;
const assertSamePlace = (before, now, when) =>
  assert(isSamePlace(before, now), `${when}: the page was at ${JSON.stringify(before)} and is at ${JSON.stringify(now)}`);

browserTests('Moving around', () => {
  browserTest('turning the phone, and going to the library and back', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    await screen.tapSentence(18);
    await screen.wait(3300);
    await screen.pause();
    const spot = await screen.spot();
    for (const size of [LANDSCAPE, PORTRAIT]) {
      await page.setViewportSize(size);
      await screen.wait(500);
      await screen.assertSpot(spot, 'turning the phone');
      await screen.assertVisible(`off the screen at ${size.width} wide`);
    }
    await page.evaluate(() => (location.hash = '#/library'));
    await screen.wait(500);
    await page.goBack();
    await screen.ready();
    await screen.assertSpot(spot, 'back from the library');
    await screen.assertVisible('off the screen after the library');

    await screen.play();
    for (let i = 0; i < 6; i++) {
      await screen.changeSpeed();
      await screen.wait(400);
    }
    const all = await screen.said({ passage: 18, word: 0 });
    assert(all.length > 12, 'the voice fell silent');
    for (const [i, word] of all.entries()) assert(i === 0 || [0, 1].includes(word - all[i - 1]), 'a change of speed moved the voice');
  });

  browserTest('looking at another part of the page', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(6);
    await screen.wait(1500);
    await screen.pause();
    const spot = await screen.spot();
    for (const part of [0.55, 0.97, 0.3]) {
      await screen.scrollTo(part);
      const top = await screen.pageTop();
      await screen.wait(1000);
      await screen.reload();
      // Pictures and notes that arrive late must not move the page
      await screen.wait(2000);
      assertSamePlace(top, await screen.pageTop(), 'after a reload');
      await screen.assertSpot(spot);
      assert.equal(await screen.backToVoice.count(), 1, 'one way back to the voice');
      for (const size of [LANDSCAPE, PORTRAIT]) {
        await screen.page.setViewportSize(size);
        await screen.wait(500);
        assertSamePlace(top, await screen.pageTop(), 'after turning the phone');
      }
      const computer = await (await reader.device({ desktop: true })).open(paper);
      const there = await computer.pageTop();
      assert(there.block === top.block || there.isAtEnd, `another device shows ${there.block}, not ${top.block}`);
      await computer.close();
    }
    await screen.backToVoice.click();
    await screen.wait(900);
    await screen.assertSpot(spot);
    await screen.assertVisible('the page did not go back to the voice');

    await screen.scrollTo(0.8);
    await screen.play();
    await screen.wait(1200);
    await screen.assertVisible('playing did not bring the page to the voice');
  });

  browserTest('a section of the Watch view is saved as a film, every line in its place', async (reader) => {
    const brief = (id) => {
      const paper = longPaper(id);
      return { ...paper, segments: paper.segments.map((s) => ({ ...s, estimatedDurationMs: 500 })) };
    };
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(brief));
    await screen.show('Watch');
    // Words drawn over each other, frame by frame. After some frames the lines break elsewhere, as when a font arrives late.
    await screen.page.evaluate(() => {
      window.testOverlaps = new Set();
      let frames = 0;
      const { fillText, clearRect } = CanvasRenderingContext2D.prototype;
      const drawn = new WeakMap();
      CanvasRenderingContext2D.prototype.clearRect = function (...box) {
        drawn.set(this, []);
        if (++frames === 5) document.querySelector('.vd-film .rd-page').style.wordSpacing = '3px';
        return clearRect.apply(this, box);
      };
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
        const words = drawn.get(this);
        const right = x + this.measureText(text).width;
        for (const w of words ?? []) if (Math.abs(w.y - y) < 8 && Math.min(w.right, right) - Math.max(w.x, x) > 6) window.testOverlaps.add(`${w.text} / ${text}`);
        words?.push({ text, x, y, right });
        return fillText.call(this, text, x, y);
      };
    });
    await screen.button('Watch options').click();
    const saved = screen.page.waitForEvent('download', { timeout: 60_000 });
    await screen.page.getByRole('button', { name: 'Save this section as a video' }).click();
    const file = await (await saved).path();
    const { size } = fs.statSync(file);
    assert(size > 10_000, `the film has ${size} bytes`);
    assert.deepEqual(await screen.page.evaluate(() => [...window.testOverlaps]), []);
  });

  browserTest('jumping along the timeline and back', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    const { page } = screen;
    const back = page.getByRole('button', { name: 'Back to where I was' });
    await screen.tapSentence(15);
    await screen.wait(2500);
    await screen.pause();
    assert.equal(await back.count(), 0);
    const before = await screen.spot();
    // Small steps are no jump
    await page.click('[aria-label="Forward 15 seconds"]');
    await page.click('[aria-label="Back 15 seconds"]');
    assert.equal(await back.count(), 0);
    const spot = await screen.spot();
    assert(Math.abs(wordNumber(spot) - wordNumber(before)) <= 1);
    const line = await page.locator('.timeline-track').boundingBox();
    for (const part of [0.8, 0.5]) {
      await page.mouse.click(line.x + line.width * part, line.y + line.height / 2);
      await screen.wait(300);
    }
    assert.notEqual((await screen.spot()).passage, spot.passage);
    await back.click();
    await screen.wait(900);
    await screen.assertSpot(spot, 'the way back');
    await screen.assertVisible('off the screen after going back');
    assert.equal(await back.count(), 0);
  });

  browserTest('a jump after listening for a while leads back to where the voice was then', async (reader) => {
    const screen = await (await reader.device({ desktop: true, settings: { playbackRate: 3 } })).open(await reader.addPaper());
    const { page } = screen;
    const jump = async (part) => {
      const line = await page.locator('.timeline-track').boundingBox();
      await page.mouse.click(line.x + line.width * part, line.y + line.height / 2);
      await screen.wait(300);
    };
    const back = page.getByRole('button', { name: 'Back to where I was' });
    const goBack = async (spot, message) => {
      await back.click();
      await screen.wait(900);
      await screen.assertSpot(spot, message);
    };

    // Read by eye so far, so the voice starts at the page, and a jump right away must not lead to the title
    await screen.scrollTo(0.5);
    await screen.play();
    await page.getByRole('button', { name: 'Start from the beginning' }).waitFor();
    await screen.wait(1000);
    await screen.pause();
    const start = await screen.spot();
    assert(start.passage > 3, `it started at passage ${start.passage}`);
    await jump(0.95);
    await goBack(start, 'the way back from where the page was');

    await jump(0.1);
    const landed = (await screen.spot()).passage;
    await screen.play();
    await until(async () => (await screen.spot()).passage >= landed + 3, 'it reads on after the jump', 60_000);
    await screen.pause();
    const heard = await screen.spot();
    await jump(0.95);
    await jump(0.7);
    await goBack(heard, 'the way back to what was heard last');
  });

  browserTest('passage by passage with the arrow keys, with a recorded voice', async (reader) => {
    reader.services.studio = true;
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    await screen.tapSentence(2);
    await until(() => screen.page.evaluate(() => window.testAudio && !window.testAudio.loop && window.testAudio.currentTime > 1), 'the recording plays');
    await screen.pause();
    const { passage } = await screen.spot();
    for (let next = passage + 1; next < 14; next++) {
      await screen.page.keyboard.press('ArrowRight');
      await until(async () => (await screen.spot()).passage === next, `on to passage ${next}`, 3000);
    }
    for (let next = 12; next > 4; next--) {
      await screen.page.keyboard.press('ArrowLeft');
      await until(async () => (await screen.spot()).passage === next, `back to passage ${next}`, 3000);
    }
  });

  for (const desktop of [false, true]) {
    const where = desktop ? 'computer' : 'phone';
    for (const round of [1, 2]) {
      browserTest(`pauses in the Watch view on a ${where}, round ${round}`, async (reader) => {
        const screen = await (await reader.device({ desktop })).open(await reader.addPaper());
        const { page } = screen;
        await screen.tapSentence(20);
        await screen.wait(1500);
        await screen.pause();
        let spot = await screen.spot();
        await screen.show('Watch');
        for (let i = 0; i < 7; i++) {
          const first = await screen.firstWordAfter(() => page.keyboard.press('Space'), spot);
          if (spot.word >= 0) assert.equal(first, wordNumber(spot), 'the video went on somewhere else');
          await screen.wait(reader.random(400, 2100));
          await page.keyboard.press('Space');
          assert(!(await screen.isPlaying()));
          spot = await screen.spot();
          await screen.wait(reader.random(100, 700));
          await screen.assertSpot(spot, 'the video moved while it was paused');
        }
        await screen.wait(900);
        await screen.assertVisible('off the screen after pauses in the video');
        await screen.show('Read');
        await screen.assertSpot(spot, 'back to Read');
        await screen.assertVisible('off the screen back in Read');
      });
    }

    browserTest(`the Watch view and back on a ${where}`, async (reader) => {
      const screen = await (await reader.device({ desktop })).open(await reader.addPaper());
      await screen.tapSentence(20);
      await screen.wait(1500);
      await screen.pause();
      const spot = await screen.spot();
      await screen.show('Watch');
      await screen.assertSpot(spot, 'into the video');
      await screen.assertVisible('off the screen in the video');
      await screen.show('Read');
      await screen.assertSpot(spot, 'back to Read');
      await screen.assertVisible('off the screen back in Read');

      await screen.scrollTo(0.7);
      const { block } = await screen.pageTop();
      await screen.show('Watch');
      assert.equal((await screen.pageTop()).block, block, 'the video shows another part');
      await screen.show('Read');
      assert.equal((await screen.pageTop()).block, block, 'Read shows another part');
      await screen.reload();
      await screen.assertSpot(spot, 'a reload after the video');
    });
  }

  for (const studio of [false, true]) {
    browserTest(`the next paper in the queue goes on from its own spot, with ${studio ? 'a recorded' : "the device's"} voice`, async (reader) => {
      reader.services.studio = studio;
      const [first, next] = [await reader.addPaper(), await reader.addPaper()];
      const device = await reader.device();
      let screen = await device.open(next);
      await screen.tapSentence(24);
      await screen.wait(3500);
      await screen.pause();
      const spot = await screen.spot();
      await reader.waitUntilSaved(next, spot);
      await screen.close();
      await reader.api('queue', { method: 'PUT', body: { paperIds: [next] } });

      screen = await device.open(first);
      await screen.tapSentence(LAST, 'last');
      await screen.page.waitForFunction((id) => location.hash.includes(id), next, { timeout: 60_000 });
      await screen.ready();
      const ahead = wordNumber(await screen.spot()) - wordNumber(spot);
      assert(ahead >= 0 && ahead <= 6, `it began ${ahead} words after its spot`);
      assert(await screen.isPlaying());
      await until(() => reader.savedSpot(first).spot?.segmentIndex === LAST, 'the first paper keeps its own spot');
    });
  }

  browserTest('a fast scroll never goes back when a line above changes its height', async (reader) => {
    const paper = await reader.addPaper();
    const { page } = await (await reader.device()).open(paper);
    const steps = await page.evaluate(async () => {
      const box = document.querySelector('.rd-scroll');
      const first = document.querySelector('[data-block]');
      const steps = [];
      for (let i = 0; i < 60; i++) {
        box.dispatchEvent(new Event('touchmove'));
        box.scrollTop += 90;
        // As equations and pictures do when they come near
        if (i % 7 === 6) first.style.paddingBottom = `${i}px`;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        steps.push(Math.round(box.scrollTop));
      }
      return steps;
    });
    const back = steps.filter((at, i) => i > 0 && at < steps[i - 1]);
    assert.deepEqual(back, [], `it went ${steps.join(' ')}`);
  });
});
