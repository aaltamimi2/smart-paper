// Deep research: a search from the chat of a paper or project, what it finds, and the ways from there into the library.

import assert from 'node:assert/strict';
import { askAi, askArchives, TITLES } from '../support/literature.js';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { longPaper, shortPaper } from './support/paper.js';

const QUESTION = 'Does cholesterol stiffen membranes?';

function openArchives(reader, { pdf } = {}) {
  reader.services.answers = (messages) => askAi(messages);
  reader.services.outside = (url) => (String(url).endsWith('.pdf') ? pdf && new Response(pdf) : askArchives(url));
}

/** The open chat of a paper, with its field set to the literature */
async function openResearch(screen) {
  await screen.page.click('.pb-chat-button');
  await screen.page.getByRole('button', { name: 'Deep research' }).click();
}
const isHere = (page) => page.getByRole('button', { name: 'This paper', exact: true }).getAttribute('aria-pressed');
const card = (page, title) => page.locator('.rs-paper').filter({ hasText: title });
const ownPaper = (title) => (id) => shortPaper(id, { title, authors: 'X. Author' });
const file = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });
const libraryOf = async (reader) => (await reader.api('papers?fields=summary')).papers.map((p) => p.title).toSorted();

/** Asks in the chat of an open paper, and waits for the summary there */
async function search(screen) {
  const { page } = screen;
  await openResearch(screen);
  await page.fill('.pb-compose textarea', QUESTION);
  await page.keyboard.press('Enter');
  await page.locator('.rs-brief').first().waitFor();
}
/** The same, and on to the page with everything */
async function searchAll(screen) {
  await search(screen);
  await screen.page.getByRole('button', { name: 'See all 2 papers' }).click();
  await screen.page.locator('.rs-paper').first().waitFor();
}
// Nothing stands out over the side of the screen. A phone then zooms out, so innerWidth grows along.
const assertFits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);

browserTests('Deep research', () => {
  for (const desktop of [true, false]) {
    browserTest(`is part of the chat, leads to all papers and back to the spot, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      openArchives(reader);
      const paper = await reader.addPaper(longPaper);
      await reader.addPaper(ownPaper(TITLES.a));
      const screen = await (await reader.device({ desktop })).open(paper);
      const { page } = screen;
      await screen.tapSentence(20);
      await screen.wait(700);
      await screen.pause();
      const spot = await screen.spot();
      assert.equal(await page.getByRole('button', { name: 'Deep research' }).count(), 0, 'it has no button outside the chat');
      await search(screen);

      assert.equal(await isHere(page), 'true', 'the next question is a quick one');
      const turn = page.locator('.exchange').last();
      assert.match(await turn.innerText(), /It depends on the lipid/);
      const brief = turn.locator('.rs-brief').filter({ hasText: TITLES.a });
      assert.equal(await brief.getByRole('button', { name: 'In your library' }).count(), 1, 'a paper of the library is recognised');
      assert.ok(await turn.evaluate((el) => el.scrollWidth <= el.clientWidth), 'it fits in the chat');
      await assertFits(page);

      // The next question is about what was found, until the reader says otherwise
      await page.getByText('About these 2 papers').waitFor();
      await page.fill('.pb-compose textarea', 'Which of these used DOPC?');
      await page.keyboard.press('Enter');
      await page.getByText('Only the one on DOPC did').first().waitFor();
      await page.getByRole('button', { name: 'Ask without the papers found' }).click();
      assert.equal(await page.getByText('About these 2 papers').count(), 0);

      await page.getByRole('button', { name: 'See all 2 papers' }).click();
      assert.match(await page.locator('.rs-answer').innerText(), /It depends on the lipid/);
      const mine = card(page, TITLES.a);
      assert.equal(await mine.getByRole('button', { name: 'In your library' }).count(), 1);
      assert.equal(await mine.getByRole('button', { name: /Add/ }).count(), 0);
      const link = card(page, TITLES.b).getByRole('link', { name: 'Open at ACS' });
      assert.equal(await link.getAttribute('href'), 'https://doi.org/10.1021/b');
      const free = mine.getByRole('link', { name: 'Free at PubMed Central' });
      assert.equal(await free.getAttribute('href'), 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5/');
      assert.match(await card(page, TITLES.b).locator('blockquote').innerText(), /did not change with cholesterol/);
      await assertFits(page);

      await screen.button('Back').click();
      await screen.ready();
      await page.getByText('Only the one on DOPC did').first().waitFor();
      await screen.assertSpot(spot, 'the reader is back where they were');
      await page.getByText('About these 2 papers').waitFor();
      const isSeen = (locator) => locator.evaluate((el) => new Promise((done) => new IntersectionObserver(([e]) => done(e.isIntersecting)).observe(el)));
      assert.ok(await isSeen(page.locator('.exchange').last()), 'the chat is at the last question');
      await page.getByRole('button', { name: 'Close chat' }).click();
      const asked = page.locator('.rd-asked').first();
      await until(async () => (await asked.evaluate((el) => getComputedStyle(el).opacity)) === '1', 'the question stands beside the text');

      // It is kept with the paper, and gone everywhere once it is deleted
      await screen.reload();
      await page.locator('.rd-asked').first().click();
      await page.locator('.rs-brief').first().waitFor();
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: 'Delete this search' }).click();
      await until(async () => (await reader.api('research')).research.length === 0, 'it is deleted');
      assert.deepEqual((await reader.api(`papers/${paper}/notebook`)).exchanges.map((e) => e.question), ['Which of these used DOPC?']);
    });
  }

  browserTest('goes on while the chat is closed, and says when it is finished', async (reader) => {
    openArchives(reader);
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(longPaper));
    const { page } = screen;
    let go;
    const held = new Promise((resolve) => (go = resolve));
    await page.route(/api\/research\/./, async (route) => {
      await held;
      await route.continue();
    });
    await openResearch(screen);
    await page.fill('.pb-compose textarea', QUESTION);
    await page.click('.pb-send');
    await page.getByText('Thinking of ways to search').waitFor();
    await page.getByRole('button', { name: 'Close chat' }).click();
    go();
    await page.getByRole('button', { name: 'Chat, new answer' }).waitFor();
    await page.locator('.rd-notice').getByRole('button', { name: 'Show' }).click();
    await page.locator('.rs-brief').first().waitFor();
  });

  browserTest('an open copy goes into the library and the chosen project with one tap', async (reader) => {
    openArchives(reader, { pdf: await makePdf(TITLES.b) });
    await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-p`, name: 'Lipids' } });
    const page = await (await reader.device({ desktop: true })).visit(`library/project/${reader.id}-p`);
    await page.getByRole('button', { name: 'Find papers' }).click();
    await page.waitForFunction(() => document.activeElement?.matches('.project-ask input'));
    await page.keyboard.type(QUESTION);
    await page.getByRole('button', { name: 'Start the search' }).click();
    const inChat = page.locator('.rs-brief').filter({ hasText: TITLES.b });
    await inChat.getByRole('button', { name: 'Add to “Lipids”' }).waitFor();
    await page.getByRole('button', { name: 'See all 2 papers' }).click();
    const found = card(page, TITLES.b);
    await found.getByRole('button', { name: 'Add to “Lipids”' }).click();
    await found.getByRole('button', { name: 'In your library' }).waitFor();
    assert.match(page.url(), /#\/research\//, 'the reader stays with the list');
    assert.deepEqual(await libraryOf(reader), [TITLES.b]);
    await until(async () => (await reader.api('projects')).projects[0].paperIds.length === 1, 'it is in the project');

    // A second search knows it
    await page.reload();
    await card(page, TITLES.b).getByRole('button', { name: 'In your library' }).waitFor();
    await page.goBack();
    await inChat.getByRole('button', { name: 'In your library' }).waitFor();
  });

  browserTest('a PDF from the publisher finds its paper, once', async (reader) => {
    openArchives(reader);
    const paper = await reader.addPaper(longPaper);
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    await searchAll(screen);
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
    await until(async () => (await page.locator('.rs-loose').count()) === 0, 'no file is left over');
  });

  browserTest('a search that stops says why, and goes on where it was', async (reader) => {
    openArchives(reader);
    let isBroken = true;
    reader.services.answers = (messages) => askAi(messages, isBroken ? { weigh: 'nothing that can be read' } : {});
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(longPaper));
    const { page } = screen;
    await openResearch(screen);
    await page.getByRole('button', { name: 'Reviews of its topic' }).click();
    await page.getByRole('alert').getByText(/could not be read/).waitFor();
    const plans = () => reader.services.asked.filter((m) => /plan a literature search/.test(JSON.stringify(m))).length;
    const before = plans();
    isBroken = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('.rs-brief').first().waitFor();
    assert.equal(plans(), before);
  });
});
