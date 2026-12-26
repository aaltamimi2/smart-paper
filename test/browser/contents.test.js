// The contents of an open paper: beside the text on a computer, in a sheet over it on a phone.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

/** The long paper, with a part in every section and in every part, a figure, and a symbol */
function crowdedPaper(id) {
  const paper = longPaper(id);
  const segments = paper.segments.map((s, i) => {
    const place = i % 9;
    if (place === 3 || place === 6) return { ...s, type: 'heading', headingLevel: place === 3 ? 2 : 3, displayText: `Heading ${i}.`, spokenText: `Heading ${i}.` };
    if (i === 10) return { ...s, type: 'figure', figureLabel: 'Figure 1', figureCaption: 'Figure 1. A long walk.' };
    return s;
  });
  return { ...paper, segments, symbolRegistry: [{ symbol: 'E', spoken: 'E', meaning: 'Energy', firstChapter: 'Part 2' }] };
}

const panel = (screen) => screen.page.locator('.companion-panel');
const tab = (screen, name) => panel(screen).getByRole('tab', { name });
const section = (screen, name) => panel(screen).locator('.section-open', { hasText: name });
const openContents = (screen) => screen.page.getByRole('button', { name: 'Contents and notes' }).click();

browserTests('Contents', () => {
  browserTest('on a phone make way for the section that was picked', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await openContents(screen);
    await tab(screen, 'Sections').waitFor();
    assert.equal(await tab(screen, 'Figures').count(), 0, 'no tab for what the paper does not have');
    await section(screen, 'Part 3').click();
    await panel(screen).waitFor({ state: 'detached' });
    await until(async () => (await screen.spot()).passage === 18 && screen.isPlaying(), 'it reads on from part 3');

    await openContents(screen);
    await until(async () => /Part 3/.test(await panel(screen).locator('[aria-current]').textContent()), 'part 3 is marked');
  });

  browserTest('on a phone can be pulled down, but not by a tap', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await openContents(screen);
    await screen.wait(400);
    const { mouse } = screen.page;
    const pull = async (by) => {
      const box = await panel(screen).boundingBox();
      await mouse.move(box.x + box.width / 2, box.y + 10);
      await mouse.down();
      await mouse.move(box.x + box.width / 2, box.y + 10 + by, { steps: 5 });
      await mouse.up();
      await screen.wait(400);
    };
    const { y } = await panel(screen).boundingBox();
    await tab(screen, 'Notes').click();
    assert.equal(await tab(screen, 'Notes').getAttribute('aria-selected'), 'true');
    await pull(30);
    assert.equal((await panel(screen).boundingBox()).y, y, 'a short pull springs back');
    await pull(150);
    assert.equal(await panel(screen).count(), 0);
  });

  browserTest('on a computer stay open and follow the voice, with the parts of its section', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(crowdedPaper));
    const names = () => panel(screen).locator('.section-title').allTextContents();
    assert.deepEqual((await names()).slice(0, 4), ['Part 1', 'Heading 3', 'Heading 6', 'Part 2']);
    await section(screen, 'Part 4').click();
    await until(async () => (await screen.spot()).passage >= 27, 'it goes to part 4');
    await until(async () => (await names())[4] === 'Heading 30', 'part 4 shows its parts');
    assert.deepEqual((await names()).slice(0, 7), ['Part 1', 'Part 2', 'Part 3', 'Part 4', 'Heading 30', 'Heading 33', 'Part 5']);

    await panel(screen).getByRole('button', { name: 'Parts of Part 1' }).click();
    assert.deepEqual((await names()).slice(0, 3), ['Part 1', 'Heading 3', 'Heading 6']);
    await panel(screen).getByRole('button', { name: 'Parts of Part 4' }).click();
    assert.match(await panel(screen).locator('[aria-current]').textContent(), /Part 4/, 'a closed section is marked itself');
  });

  browserTest('mark the section on the screen, and show beside it where the voice is', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(crowdedPaper));
    const here = () => panel(screen).locator('[aria-current] .section-title').textContent();
    const voice = panel(screen).locator('li', { has: screen.page.getByLabel('The voice is here') });
    await screen.listenFrom(1);
    assert.equal(await here(), 'Part 1');
    assert.equal(await voice.count(), 0);
    const scroller = screen.page.locator('.rd-scroll');
    await scroller.dispatchEvent('wheel');
    await scroller.evaluate((el) => el.scrollBy(0, el.querySelector('[data-segment="45"]').getBoundingClientRect().top - 120));
    await until(async () => (await here()) === 'Part 6', 'part 6 is marked');
    assert.match(await voice.textContent(), /Part 1/);
    await screen.play();
    await until(async () => (await here()) === 'Part 1', 'it goes back with the voice');
    assert.equal(await voice.count(), 0);
  });

  browserTest('list the figures, equations and symbols, which lead to their places', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(crowdedPaper));
    await tab(screen, 'Figures').click();
    const figure = panel(screen).getByRole('button', { name: /^Figure 1/ });
    assert.match(await figure.innerText(), /A long walk/);
    await figure.click();
    await until(async () => (await screen.page.locator('.rd-page [data-segment="10"].is-active').count()) > 0, 'the figure is being read');
    await tab(screen, 'Equations').click();
    await until(async () => (await panel(screen).locator('.cp-card .katex').count()) === 8, 'the equations are drawn');
    await panel(screen).getByRole('button', { name: /Energy/ }).click();
    await until(async () => (await screen.spot()).passage === 9, 'it goes to where the symbol comes up');
  });
});
