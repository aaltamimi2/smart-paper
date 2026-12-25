// Deep research: a question from an open paper, what it finds, and the ways from there into the library.

import assert from 'node:assert/strict';
import { pauses } from '../../server/archives.js';
import { askAi, askArchives, TITLES } from '../support/literature.js';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { longPaper, shortPaper } from './support/paper.js';

// The made-up archives don't have to be spared
pauses.wait = async () => {};

const QUESTION = 'Does cholesterol stiffen membranes?';

function openArchives(reader, { pdf } = {}) {
  reader.services.answers = (messages) => askAi(messages);
  reader.services.outside = (url) => (String(url).endsWith('.pdf') ? pdf && new Response(pdf) : askArchives(url));
}

const openResearch = async (screen) => {
  const button = screen.page.getByRole('button', { name: /^Deep research/ });
  if (!(await button.isVisible())) await screen.button('More').click();
  await button.click();
};
const card = (page, title) => page.locator('.rs-paper').filter({ hasText: title });
const ownPaper = (title) => (id) => shortPaper(id, { title, authors: 'X. Author' });
const file = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });
const libraryOf = async (reader) => (await reader.api('papers?fields=summary')).papers.map((p) => p.title).toSorted();

/** Asks from the menu of an open paper, and opens what was found */
async function search(screen) {
  const { page } = screen;
  await openResearch(screen);
  await page.getByLabel('What are you looking for?').fill(QUESTION);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.locator('.rd-notice').getByRole('button', { name: 'Show' }).click();
  await page.locator('.rs-paper').first().waitFor();
}

browserTests('Deep research', () => {
  for (const desktop of [true, false]) {
    browserTest(`goes on while the paper is read, and keeps the spot, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      openArchives(reader);
      const paper = await reader.addPaper(longPaper);
      await reader.addPaper(ownPaper(TITLES.a));
      const screen = await (await reader.device({ desktop })).open(paper);
      const { page } = screen;
      if (desktop) {
        const names = await page.locator('.rd-toolbar .rd-worded').allInnerTexts();
        assert.deepEqual(names.map((n) => n.replace(/\s*Beta$/, '').trim()), ['Finish', 'Research', 'AI readers']);
      }
      await screen.tapSentence(20);
      await screen.wait(700);
      await screen.pause();
      const spot = await screen.spot();
      await search(screen);

      assert.match(await page.locator('.rs-answer').innerText(), /It depends on the lipid/);
      const mine = card(page, TITLES.a);
      assert.equal(await mine.getByRole('button', { name: 'In your library' }).count(), 1, 'a paper of the library is recognised');
      assert.equal(await mine.getByRole('button', { name: /Add/ }).count(), 0);
      const link = card(page, TITLES.b).getByRole('link', { name: 'Open at ACS' });
      assert.equal(await link.getAttribute('href'), 'https://doi.org/10.1021/b');
      const free = mine.getByRole('link', { name: 'Free at PubMed Central' });
      assert.equal(await free.getAttribute('href'), 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5/');
      assert.match(await card(page, TITLES.b).locator('blockquote').innerText(), /did not change with cholesterol/);
      // Nothing stands out over the side of the screen. A phone then zooms out, so innerWidth grows along.
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);

      await screen.button('Back').click();
      await screen.ready();
      await screen.assertSpot(spot, 'the reader is back where they were');
      await openResearch(screen);
      await page.getByRole('list', { name: 'Your searches' }).getByRole('button', { name: /2 papers found/ }).waitFor();
    });
  }

  browserTest('an open copy goes into the library and the chosen project with one tap', async (reader) => {
    openArchives(reader, { pdf: await makePdf(TITLES.b) });
    await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-p`, name: 'Lipids' } });
    const page = await (await reader.device({ desktop: true })).visit(`library/project/${reader.id}-p`);
    await page.getByRole('button', { name: 'Find papers' }).click();
    await page.getByLabel('What are you looking for?').fill(QUESTION);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const found = card(page, TITLES.b);
    await found.getByRole('button', { name: 'Add to “Lipids”' }).click();
    await found.getByRole('button', { name: 'In your library' }).waitFor();
    assert.match(page.url(), /#\/research\//, 'the reader stays with the list');
    assert.deepEqual(await libraryOf(reader), [TITLES.b]);
    await until(async () => (await reader.api('projects')).projects[0].paperIds.length === 1, 'it is in the project');

    // A second search knows it
    await page.reload();
    await card(page, TITLES.b).getByRole('button', { name: 'In your library' }).waitFor();
  });

  browserTest('a PDF from the publisher finds its paper, once', async (reader) => {
    openArchives(reader);
    const paper = await reader.addPaper(longPaper);
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    await search(screen);
    const closed = card(page, TITLES.a);
    const input = closed.locator('input[type=file]');

    // Of another paper: the reader is asked, and nothing is added
    await input.setInputFiles(file('other.pdf', await makePdf(TITLES.d)));
    await closed.getByText('This PDF seems to be another paper').waitFor();
    await closed.getByRole('button', { name: 'Leave it out' }).click();
    assert.equal((await libraryOf(reader)).length, 1);

    await input.setInputFiles(file('main.pdf', await makePdf(TITLES.a)));
    await closed.getByRole('button', { name: 'In your library' }).waitFor();
    assert.deepEqual((await libraryOf(reader)).slice(1), [TITLES.a]);

    // Dropped on the page, without saying which it is: the first is there already, the second is new
    const files = [['again.pdf', await makePdf(TITLES.a)], ['b.pdf', await makePdf(TITLES.b)]].map(([name, pdf]) => [name, pdf.toString('base64')]);
    await page.evaluate((files) => {
      const data = new DataTransfer();
      for (const [name, text] of files) data.items.add(new File([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, files);
    await card(page, TITLES.b).getByRole('button', { name: 'In your library' }).waitFor();
    assert.equal((await libraryOf(reader)).length, 3, 'no paper is there twice');
    assert.equal(await page.locator('.rs-loose').count(), 0);
  });

  browserTest('a search that stops says why, and goes on where it was', async (reader) => {
    openArchives(reader);
    let isBroken = true;
    reader.services.answers = (messages) => askAi(messages, isBroken ? { weigh: 'nothing that can be read' } : {});
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(longPaper));
    const { page } = screen;
    await openResearch(screen);
    await page.getByRole('button', { name: 'Reviews of its topic' }).click();
    await page.getByRole('list', { name: 'Your searches' }).getByRole('button', { name: /Stopped/ }).click();
    await page.getByRole('alert').getByText(/could not be read/).waitFor();
    const plans = () => reader.services.asked.filter((m) => /plan a literature search/.test(JSON.stringify(m))).length;
    const before = plans();
    isBroken = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('.rs-paper').first().waitFor();
    assert.equal(plans(), before);
  });
});
