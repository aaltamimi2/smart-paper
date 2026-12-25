// Equations have no words that light up, but they can be selected and marked like the text around them.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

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
});
