// Equations have no words that light up, but they can be selected and marked like the text around them.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const EQUATION = 5;

browserTests('Equations', () => {
  browserTest('selected with the mouse, the voice stays where it is, and the highlight shows and can be taken off', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    const saved = async () => (await reader.api(`papers/${paper}/notebook`)).notes;
    await screen.tapSentence(2);
    await until(async () => (await screen.spot()).word >= 2, 'it reads');
    await screen.pause();
    const spot = await screen.spot();

    const equation = page.locator(`.rd-equation[data-segment="${EQUATION}"]`);
    await equation.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await equation.locator('.katex-html .base').last().boundingBox();
    await page.mouse.move(x + 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width - 2, y + height / 2, { steps: 5 });
    await page.mouse.up();
    await screen.button('Highlight').waitFor();
    assert(!(await screen.isPlaying()), 'the voice started');
    await screen.assertSpot(spot, 'the voice went to the equation');

    await screen.button('Highlight').click();
    await page.locator(`.rd-equation.rd-marked[data-segment="${EQUATION}"]`).waitFor();
    await until(async () => (await saved()).length === 1, 'it is saved');
    const [note] = await saved();
    assert.deepEqual(note.place, { from: [EQUATION, 0], to: [EQUATION, 0] });
    assert.equal(note.quote, '$E = mc^2$');

    await equation.click();
    await screen.button('Remove').click();
    await until(async () => (await saved()).length === 0, 'it is taken off');
    await screen.assertSpot(spot);

    await equation.click();
    await until(async () => (await screen.spot()).passage === EQUATION && (await screen.isPlaying()), 'a tap reads the equation');
  });

  browserTest('that are too wide for a phone shrink, and fade where they are cut off', async (reader) => {
    const terms = (n) => Array.from({ length: n }, (_, i) => `x_{${i}}`).join(' + ');
    const latex = { 5: `y = ${terms(9)}`, 14: `y = ${terms(40)}` };
    const wide = (id) => {
      const paper = longPaper(id);
      return { ...paper, segments: paper.segments.map((s, i) => (latex[i] ? { ...s, latex: latex[i], displayText: latex[i] } : s)) };
    };
    const { page } = await (await reader.device()).open(await reader.addPaper(wide));
    const look = (segment) =>
      page.locator(`.rd-equation[data-segment="${segment}"] .rd-tex`).evaluate((el) => {
        const { maskImage, fontSize } = getComputedStyle(el);
        return { isCut: el.scrollWidth > el.clientWidth + 2, fades: maskImage !== 'none', size: parseFloat(fontSize) / parseFloat(getComputedStyle(el.parentElement).fontSize) };
      });
    const fitted = await until(async () => {
      const now = await look(5);
      return !now.isCut && now;
    }, 'the shorter one fits');
    assert(fitted.size < 1 && !fitted.fades, JSON.stringify(fitted));
    const cut = await look(14);
    assert(cut.isCut && cut.fades && cut.size >= 0.7, JSON.stringify(cut));
    const sides = () => page.locator('.rd-equation[data-segment="14"] .rd-tex').getAttribute('data-cut');
    assert.equal(await sides(), 'end');
    await page.locator('.rd-equation[data-segment="14"] .rd-tex').evaluate((el) => el.scrollTo(el.scrollWidth, 0));
    await until(async () => (await sides()) === 'start', 'the other end fades');
  });
});
