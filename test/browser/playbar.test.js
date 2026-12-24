// The play bar: it can be moved anywhere, never hides the line being read, and holds the chat.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const WINDOW = { width: 1440, height: 900 };
/** Where the bar is dragged to */
const PLACES = {
  'at its own place': null,
  'at the top right': [1400, 90],
  'at the top': [720, 80],
  'in the middle': [720, 450],
  'at the left': [200, 500],
  'at the bottom right': [1400, 880],
};

const bar = (screen) =>
  screen.page.evaluate(() => {
    const { left, top, right, bottom } = document.querySelector('.transport-bar').getBoundingClientRect();
    return { left, top, right, bottom };
  });

async function drag(screen, [x, y], handle = '.pb-grip') {
  const { mouse } = screen.page;
  const box = await screen.page.locator(handle).first().boundingBox();
  await mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await mouse.down();
  await mouse.move(x, y, { steps: 10 });
  await screen.wait(120);
  await mouse.up();
  await screen.wait(650);
}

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

browserTests('The play bar', () => {
  browserTest('is dragged into a corner and stays there', async (reader) => {
    const device = await reader.device({ desktop: true, context: { viewport: WINDOW } });
    const screen = await device.open(await reader.addPaper());
    await closePanel(screen);
    await drag(screen, [1400, 90]);
    const there = await bar(screen);
    assert(there.right > WINDOW.width - 30 && there.top < 90, JSON.stringify(there));
    await screen.reload();
    await screen.wait(400);
    await closePanel(screen);
    const later = await bar(screen);
    assert(Math.abs(later.right - there.right) < 3 && Math.abs(later.top - there.top) < 3, `after a reload: ${JSON.stringify(later)}`);
    await screen.page.setViewportSize({ width: 1100, height: 700 });
    await screen.wait(600);
    assert((await bar(screen)).right <= 1100, 'off the screen in a smaller window');

    // Dragging by a button does not press it
    await drag(screen, [500, 450], '#play-pause-btn');
    assert(!(await screen.isPlaying()));
    await screen.play();
    assert(await screen.isPlaying());
  });

  for (const view of ['Read', 'Video']) {
    for (const [name, place] of Object.entries(PLACES)) {
      browserTest(`${name} leaves the line being read in the clear, in ${view}`, async (reader) => {
        const screen = await (await reader.device({ desktop: true, context: { viewport: WINDOW } })).open(await reader.addPaper());
        await closePanel(screen);
        await screen.tapSentence(12);
        if (view === 'Video') await screen.show('Video');
        await screen.page.mouse.move(700, 400);
        if (place) await drag(screen, place);
        await screen.wait(900);
        await assertLineInTheClear(screen, 'reading');
        await screen.page.mouse.move(720, 430);
        await screen.page.mouse.move(700, 400);
        await screen.wait(300);
        await screen.page.click('.pb-chat-button');
        await screen.wait(700);
        await assertLineInTheClear(screen, 'with the chat open');
      });
    }
  }

  browserTest('leaves the line in the clear on a phone', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.tapSentence(12);
    await screen.wait(900);
    await assertLineInTheClear(screen, 'reading');
    await screen.page.click('.pb-chat-button');
    await screen.wait(700);
    await assertLineInTheClear(screen, 'with the chat open');
  });

  browserTest('has its own place in full screen, and fades while a video plays', async (reader) => {
    const screen = await (await reader.device({ desktop: true, context: { viewport: WINDOW } })).open(await reader.addPaper());
    const { page } = screen;
    const opacity = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.transport-bar')).opacity));
    await screen.show('Video');
    const inWindow = await bar(screen);
    await screen.button('Full screen').click();
    await page.waitForFunction(() => document.fullscreenElement);
    await screen.wait(600);
    await drag(screen, [1400, 90]);
    await screen.button('Leave full screen').click();
    await page.waitForFunction(() => !document.fullscreenElement);
    await screen.wait(600);
    assert(Math.abs((await bar(screen)).top - inWindow.top) < 3, 'the window lost its own place');
    await screen.button('Full screen').click();
    await screen.wait(900);
    assert((await bar(screen)).top < 90, 'full screen lost its own place');

    await screen.play();
    await page.mouse.move(400, 500);
    await until(async () => (await opacity()) < 0.1, 'it fades out while playing');
    await page.mouse.move(420, 520);
    await until(async () => (await opacity()) > 0.9, 'it comes back with the mouse');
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
    await page.click('.pb-chat-button');
    await page.locator('.pb-answer', { hasText: 'keeps it small' }).waitFor();
  });
});
