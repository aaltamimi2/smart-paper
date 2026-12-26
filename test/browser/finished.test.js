// Marking a paper as finished by hand, from its page and while reading it.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const paperOf = async (reader, id) => (await reader.api('papers')).papers.find((p) => p.id === id);
const sheetOf = (page) => page.getByRole('dialog', { name: 'You finished this paper' });
const button = (place, name) => place.getByRole('button', { name, exact: true });

browserTests('Mark as finished', () => {
  for (const desktop of [false, true]) {
    browserTest(`is one tap on a paper's page, and can be taken back, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const id = await reader.addPaper();
      const page = await (await reader.device({ desktop })).visit(`paper/${id}`);
      await button(page, 'Mark as finished').click();
      await sheetOf(page).waitFor();
      const saved = await until(async () => {
        const paper = await paperOf(reader, id);
        return paper.shelf === 'read' && paper;
      }, 'the library has it on the Read shelf');
      assert.match(saved.finishedOn, /^\d{4}-\d\d-\d\d$/);

      await sheetOf(page).getByRole('button', { name: 'I haven’t finished it yet' }).click();
      await button(page, 'Mark as finished').waitFor();
      await until(async () => !(await paperOf(reader, id)).finishedOn, 'the date is gone');
      // It was never started, so it isn't among the papers being read either
      await button(page, 'Want to read').waitFor();
    });
  }

  browserTest('a finished paper keeps its date when the button is tapped again', async (reader) => {
    const id = await reader.addPaper(longPaper, { shelf: 'read', finishedOn: '2026-03-04' });
    const page = await (await reader.device()).visit(`paper/${id}`);
    await page.getByRole('button', { name: /^Finished Mar 4/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Shelf, projects and tags' });
    await sheet.getByRole('button', { name: 'Read', exact: true, pressed: true }).waitFor();
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /^Finished Mar 4/ }).waitFor();
    assert.equal((await paperOf(reader, id)).finishedOn, '2026-03-04');
  });

  browserTest('stands below the text, above the references, and leaves the reading spot alone', async (reader) => {
    const id = await reader.addPaper();
    const screen = await (await reader.device()).open(id);
    const { page } = screen;
    const before = await screen.spot();
    const mark = page.locator('.rd-page').getByRole('button', { name: 'Mark as finished' });
    await mark.scrollIntoViewIfNeeded();
    const isBetween = await mark.evaluate((el) => {
      const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return isBefore([...document.querySelectorAll('.rd-run')].at(-1), el) && isBefore(el, document.querySelector('.rd-reference'));
    });
    assert(isBetween, 'it is somewhere else');
    const top = await page.locator('.rd-scroll').evaluate((el) => el.scrollTop);
    await mark.click();
    await button(sheetOf(page), 'Done').click();
    await page.locator('.rd-page').getByRole('button', { name: 'Finished', exact: true }).waitFor();
    assert.equal(await page.locator('.rd-scroll').evaluate((el) => el.scrollTop), top, 'the page moved');
    await screen.assertSpot(before, 'the spot moved');
    await until(async () => (await paperOf(reader, id)).shelf === 'read', 'the library has it');
    assert.equal(await page.locator('.rd-toolbar .finish-btn').count(), 0, 'a phone has no room for a second one');
    await screen.button('More').click();
    await page.locator('.rd-look-menu').getByRole('button', { name: 'Finished', exact: true }).waitFor();
  });

  browserTest('is among the controls on a computer, and the voice reads on', async (reader) => {
    const id = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(id);
    const { page } = screen;
    await screen.play();
    await page.locator('.rd-toolbar').getByRole('button', { name: 'Mark as finished' }).click();
    await button(sheetOf(page), 'Done').click();
    assert(await screen.isPlaying(), 'the voice stopped');
    await page.locator('.rd-toolbar').getByRole('button', { name: 'Finished', exact: true }).waitFor();
  });

  browserTest('shows its sheet also while a different paper is playing', async (reader) => {
    const [playing, other] = [await reader.addPaper(), await reader.addPaper()];
    const screen = await (await reader.device()).open(playing);
    await screen.play();
    await screen.page.evaluate((id) => (location.hash = `#/paper/${id}`), other);
    await button(screen.page, 'Mark as finished').click();
    await sheetOf(screen.page).waitFor();
    assert.equal(await sheetOf(screen.page).getByText('Next from your queue').count(), 0);
    assert.equal((await paperOf(reader, playing)).shelf, 'reading');
  });
});
