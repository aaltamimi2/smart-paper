// The play bar: it stays at the bottom, never hides the line being read, and holds the chat.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { LAST, longPaper } from './support/paper.js';

const WINDOW = { width: 1440, height: 900 };
const SCREENS = {
  'a phone': {},
  'a small phone': { context: { viewport: { width: 320, height: 568 } } },
  'a phone held sideways': { context: { viewport: { width: 750, height: 340 } } },
  'a tablet': { context: { viewport: { width: 820, height: 1100 } } },
  'a computer': { desktop: true, context: { viewport: WINDOW } },
};

const bar = (screen) =>
  screen.page.evaluate(() => {
    const { left, top, right, bottom } = document.querySelector('.transport-bar').getBoundingClientRect();
    return { left, top, right, bottom };
  });

const size = (page) => page.viewportSize();

async function closePanel(screen) {
  const close = screen.page.getByRole('button', { name: 'Close panel' });
  if (await close.count()) await close.click();
  await screen.wait(400);
}

/** Looks many times whether the word being said is on the screen and beside the bar, not behind it */
async function assertLineInTheClear(screen, when, ms = 5000) {
  const { looks, hidden, example } = await screen.page.evaluate(async (ms) => {
    const end = performance.now() + ms;
    const found = { looks: 0, hidden: 0, example: null };
    while (performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 90));
      const lit = document.querySelector('.is-word') ?? document.querySelector('.rd-equation.is-active');
      if (!lit) continue;
      // A word with hyphens can stand on two lines
      const lines = [...lit.getClientRects()];
      const bar = document.querySelector('.transport-bar').getBoundingClientRect();
      const view = document.querySelector('.rd-scroll, .vd-scroll').getBoundingClientRect();
      // The room above and below the letters may touch the bar
      const isBehind = lines.some(({ left, right, top, bottom, height }) => {
        const room = height * 0.2;
        return right > bar.left && left < bar.right && bottom - room > bar.top && top + room < bar.bottom;
      });
      const isOff = lines.every(({ top, bottom }) => bottom < view.top + 56 || top > view.bottom);
      found.looks++;
      if (isBehind || isOff) {
        found.hidden++;
        found.example = { isBehind, isOff, word: lines.map(({ top, bottom }) => [top, bottom]), bar: [bar.top, bar.bottom] };
      }
    }
    return found;
  }, ms);
  assert(looks > 8, `${when}: nothing was read`);
  // The page takes a moment to follow the voice to the next line
  assert(hidden <= looks * 0.15, `${when}: hidden in ${hidden} of ${looks} looks, as in ${JSON.stringify(example)}`);
}

/** How far the line through the paper is filled, from 0 to 1 */
const filled = (screen) => screen.page.evaluate(() => parseFloat(document.querySelector('.timeline-fill').style.width) / 100);

browserTests('The play bar', () => {
  browserTest('fills its line while a passage is read, up to the word where the voice pauses', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    await screen.tapSentence(2);
    await screen.wait(500);
    const widths = new Set();
    for (let i = 0; i < 12; i++) {
      widths.add(await filled(screen));
      await screen.wait(250);
    }
    assert(widths.size >= 6, `it had only ${widths.size} lengths in 3 seconds`);
    await screen.pause();
    const { passage, word } = await screen.spot();
    assert.equal(passage, 2, 'the voice left the passage');
    const { segments, estimatedDurationMs } = longPaper('');
    const before = segments.slice(0, passage).reduce((sum, s) => sum + s.estimatedDurationMs, 0);
    const wordMs = segments[passage].estimatedDurationMs / segments[passage].spokenText.split(' ').length;
    const ms = (await filled(screen)) * estimatedDurationMs - before;
    assert(ms >= (word - 0.1) * wordMs && ms <= (word + 1.1) * wordMs, `it is at word ${ms / wordMs}, and the voice paused at ${word}`);
  });

  for (const [name, options] of Object.entries(SCREENS)) {
    browserTest(`is a low row at the bottom of ${name}, with every button in it`, async (reader) => {
      const screen = await (await reader.device(options)).open(await reader.addPaper());
      await closePanel(screen);
      const { page } = screen;
      const { width, height } = size(page);
      const { left, top, right, bottom } = await bar(screen);
      assert.deepEqual([left, right, bottom], [0, width, height]);
      assert(bottom - top <= 72, `it is ${bottom - top} pixels high`);
      for (const label of ['Speed 1 times. Tap to change.', 'Queue', 'Back 15 seconds', 'Play', 'Forward 15 seconds', 'Voice note here', 'Chat about this paper', 'Call the AI']) {
        const button = await screen.button(label).boundingBox();
        assert(button, `${label} is missing`);
        assert(button.x >= 0 && button.x + button.width <= width && button.y + button.height <= height, `${label} is off the screen`);
        assert(button.width >= 32 && button.height >= 44, `${label} is hard to hit: ${JSON.stringify(button)}`);
      }
    });

    for (const view of ['Read', 'Watch']) {
      browserTest(`leaves the line being read in the clear on ${name}, in ${view}`, async (reader) => {
        const screen = await (await reader.device(options)).open(await reader.addPaper());
        const { page } = screen;
        await closePanel(screen);
        await screen.tapSentence(12);
        if (view === 'Watch') await screen.show('Watch');
        // A phone held sideways shows the video in a full screen of its own
        if (await page.locator('.is-theater').count()) return assert.equal((await page.locator('.transport-bar').boundingBox())?.height ?? 0, 0);
        await screen.wait(900);
        await assertLineInTheClear(screen, 'reading');
        await page.mouse.move(size(page).width / 2, 130);
        await page.mouse.move(size(page).width / 2, 140);
        await screen.wait(300);
        await page.click('.pb-chat-button');
        await screen.wait(700);
        // On its side, a phone has room for the chat or for the line, which is back when the chat is closed
        const isLow = view === 'Read' && size(page).height < 400;
        if (isLow) await page.getByRole('button', { name: 'Close chat' }).click();
        await screen.wait(isLow ? 700 : 0);
        await assertLineInTheClear(screen, isLow ? 'after the chat' : 'with the chat open');
      });
    }
  }

  browserTest('fades while a video plays, and comes back with the mouse', async (reader) => {
    const screen = await (await reader.device({ desktop: true, context: { viewport: WINDOW } })).open(await reader.addPaper());
    const { page } = screen;
    const opacity = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.transport-bar')).opacity));
    await screen.show('Watch');
    await screen.button('Full screen').click();
    await page.waitForFunction(() => document.fullscreenElement);
    await screen.play();
    await page.mouse.move(400, 500);
    await until(async () => (await opacity()) < 0.1, 'it fades out while playing');
    await page.mouse.move(420, 520);
    await until(async () => (await opacity()) > 0.9, 'it comes back with the mouse');
  });

  browserTest('moves through the paper by its timeline', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    await screen.tapSentence(3);
    await screen.wait(1200);
    await screen.pause();
    const track = await page.locator('.timeline-track').boundingBox();
    await page.touchscreen.tap(track.x + track.width / 2, track.y + track.height / 2);
    await screen.wait(500);
    const at = Number(await page.locator('.timeline-track').getAttribute('aria-valuenow'));
    const all = Number(await page.locator('.timeline-track').getAttribute('aria-valuemax'));
    assert(Math.abs(at / all - 0.5) < 0.04, `it went to ${at} of ${all}`);
    assert((await screen.spot()).passage > 5);
    await screen.button('Back to where I was').click();
    await screen.wait(300);
    assert.equal((await screen.spot()).passage, 3);
  });

  browserTest('marks the sections on the timeline, unless they are too many to tell apart', async (reader) => {
    const device = await reader.device();
    const marks = async (screen) => screen.page.locator('.timeline-tick').count();
    assert.equal(await marks(await device.open(await reader.addPaper())), 7);
    const chapters = Array.from({ length: LAST + 1 }, (_, i) => ({ id: `ch${i}`, title: `Part ${i + 1}`, startSegmentIndex: i, endSegmentIndex: i }));
    assert.equal(await marks(await device.open(await reader.addPaper(longPaper, { chapters }))), 0);
  });

  browserTest('answers questions while the voice reads on', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    const { page } = screen;
    await screen.play();
    await page.click('.pb-chat-button');
    await page.focus('.pb-compose textarea');
    const said = await screen.wordsSaid();
    reader.services.aiRefuses = 401;
    await page.keyboard.type('Why is this scaled?');
    assert(await screen.isPlaying(), 'a space typed in the chat paused the voice');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.pb-problem');

    reader.services.aiRefuses = 0;
    reader.services.answers = 'The **scale** keeps it small.\n\n- one\n- two <img src=x onerror=alert(1)>';
    await page.locator('.pb-problem').getByText('Try again').click();
    await page.waitForSelector('.pb-answer strong');
    assert.equal(await page.locator('.pb-answer img').count(), 0, 'an answer put its own HTML on the page');
    assert(JSON.stringify(reader.services.asked.at(-1)).includes('Why is this scaled?'));
    assert((await screen.wordsSaid()) > said + 3, 'the voice stopped');

    await screen.reload();
    // Beside the passage it was asked at, wherever the voice is by now
    await page.locator('.rd-asked', { hasText: 'keeps it small' }).getByRole('button', { name: 'Why is this scaled?' }).click();
    await page.locator('.pb-answer', { hasText: 'keeps it small' }).waitFor();
  });

  browserTest('a finger that lands a little above the timeline moves it too', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { x, y, width } = await screen.page.locator('.timeline-track').boundingBox();
    await screen.page.touchscreen.tap(x + width / 2, y - 10);
    await until(async () => (await screen.spot()).passage > 20, 'the voice is in the middle of the paper');
  });

  browserTest('every button fits on the smallest phone', async (reader) => {
    const device = await reader.device({ context: { viewport: { width: 320, height: 568 } } });
    const screen = await device.open(await reader.addPaper());
    const last = await screen.page.locator('.rd-toolbar button').last().boundingBox();
    assert(last.x + last.width <= 320, `the last button ends at ${last.x + last.width}`);
  });
});
