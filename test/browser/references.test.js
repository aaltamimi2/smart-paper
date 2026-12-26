// References in the text: tapping one opens it beside the line and leaves page and spot alone, and leads into the library.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { longPaper, shortPaper } from './support/paper.js';

const TITLES = { free: 'Drops of oil in water and in wine', closed: 'Rafts in the sea of membrane lipids', book: 'A thesis on nothing at all' };
const HERE = 20;
const FIGURE = 50;
const PASSAGE = `.rd-run[data-segment="${HERE}"]`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** The long paper, which names three works and a figure in one passage, and one of them again at its end */
function citing(id) {
  const made = longPaper(id);
  const texts = { [HERE]: ' Drops mix [1, 2] and end [3], as in Fig. 1.', 60: ' So it was [2].' };
  const drop = { type: 'figure', figureLabel: 'Figure 1', figureCaption: 'Figure 1. A drop.', displayText: 'Figure 1. A drop.', assetKey: 'fig-1' };
  const entries = [`Lee K, Wu M. ${TITLES.free}. J Mem 2020;1:2. doi:10.1234/free`, `Poe E. ${TITLES.closed}. J Mem 2001;3:4. doi:10.1234/closed`, `Unknown A. ${TITLES.book}. 1999.`];
  return {
    ...made,
    segments: made.segments.map((s, i) => (i === FIGURE ? { ...s, ...drop } : texts[i] ? { ...s, displayText: s.displayText + texts[i] } : s)),
    unread: entries.map((text, i) => ({ kind: 'reference', text: `[${i + 1}] ${text}`, afterSegmentIndex: made.segments.length - 1 })),
  };
}

const RECORDS = [
  { source: 'MED', id: '1', doi: '10.1234/free', title: `${TITLES.free}.`, authorString: 'Lee K, Wu M.', journalTitle: 'J Mem', pubYear: '2020', citedByCount: 40, abstractText: 'We looked at drops.', pmcid: 'PMC7', isOpenAccess: 'Y' },
  { source: 'MED', id: '2', doi: '10.1234/closed', title: `${TITLES.closed}.`, authorString: 'Poe E.', journalTitle: 'J Mem', pubYear: '2001', citedByCount: 4100 },
];

/** Stand-ins for the archives, which know two of the works, and for the AI, which gives one of them two stars */
function openArchives(reader, { pdf } = {}) {
  const say = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data));
  reader.services.answers = '{"stars": [[2, 2, "Named the lipid raft"]]}';
  reader.services.outside = (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (pathname.endsWith('.pdf')) return pdf && new Response(pdf);
    if (hostname === 'www.ebi.ac.uk') {
      const query = searchParams.get('query') ?? '';
      return say({ resultList: { result: RECORDS.filter((r) => query.includes(r.doi) || query.includes(`EXT_ID:${r.id} `)) } });
    }
    if (hostname === 'pmc-oa-opendata.s3.amazonaws.com') return say('<Key>PMC7.1/PMC7.1.pdf</Key>');
    if (hostname === 'api.crossref.org') return say({ message: pathname === '/works' ? { items: [] } : {} });
  };
}

/** The first place in the text that leads to an entry of the list, and to the figure */
const cite = (page, n) => page.locator(`.rd-cite[data-refs="${n - 1}"]`).first();
const figure = (page) => page.locator('.rd-cite[data-float]').first();
const card = (page) => page.locator('.rf-card');
const libraryOf = async (reader) => (await reader.api('papers?fields=summary')).papers.map((p) => p.title).toSorted();

/** Where a word of the passage stands that nothing covers */
const freeWord = (page) =>
  page.evaluate((passage) => {
    for (const word of document.querySelectorAll(`${passage} [data-w]`)) {
      const { x, y, width, height } = word.getBoundingClientRect();
      const at = [x + width / 2, y + height / 2];
      if (y > 0 && document.elementFromPoint(...at) === word) return at;
    }
  }, PASSAGE);

/** Reads a little of the passage with the references, and pauses */
async function readHere(screen) {
  await screen.tapSentence(HERE);
  await screen.wait(900);
  await screen.pause();
  await figure(screen.page).scrollIntoViewIfNeeded();
  await screen.wait(400);
  return { spot: await screen.spot(), top: await screen.pageTop() };
}
async function assertUnmoved(screen, before, when) {
  await screen.assertSpot(before.spot, `${when}: the spot`);
  assert.deepEqual(await screen.pageTop(), before.top, `${when}: the page`);
  assert.equal(await screen.isPlaying(), false, `${when}: it plays`);
}

browserTests('References', () => {
  for (const [name, options] of [
    ['a computer', { desktop: true }],
    ['a phone', {}],
    ['a phone on its side', { context: { viewport: { width: 667, height: 375 } } }],
  ]) {
    browserTest(`one opens beside its line and moves nothing, on ${name}`, async (reader) => {
      openArchives(reader);
      const id = await reader.addPaper(citing);
      const screen = await (await reader.device(options)).open(id);
      const { page } = screen;
      const before = await readHere(screen);

      await cite(page, 1).click();
      await card(page).getByRole('heading', { name: TITLES.free }).waitFor();
      await card(page).getByText('We looked at drops.').waitFor();
      await assertUnmoved(screen, before, 'open');
      const [box, line] = [await card(page).boundingBox(), await cite(page, 1).boundingBox()];
      const isOver = box.x < line.x + line.width && line.x < box.x + box.width && box.y < line.y + line.height && line.y < box.y + box.height;
      assert.ok(!isOver, 'the card lies on the line that was tapped');
      if (options.desktop) assert.ok(box.x > (await page.locator(PASSAGE).first().boundingBox()).x + 400, 'it stands in the margin');

      await card(page).getByRole('button', { name: '2', exact: true }).click();
      await card(page).getByRole('heading', { name: TITLES.closed }).waitFor();
      await cite(page, 3).click();
      await card(page).getByText(TITLES.book).waitFor();
      await assertUnmoved(screen, before, 'another one');

      // A tap on the page closes it, and is not taken for "play from here"
      await page.mouse.click(...(await freeWord(page)));
      await until(async () => !(await card(page).count()), 'the card closes');
      await screen.wait(300);
      await assertUnmoved(screen, before, 'closed');
    });
  }

  browserTest('the keyboard opens one and comes back to it', async (reader) => {
    openArchives(reader);
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper(citing));
    const before = await readHere(screen);
    await cite(screen.page, 2).focus();
    await screen.page.keyboard.press('Enter');
    await card(screen.page).getByRole('heading', { name: TITLES.closed }).waitFor();
    await screen.page.keyboard.press('Escape');
    await until(async () => !(await card(screen.page).count()), 'the card closes');
    assert.equal(await screen.page.evaluate(() => document.activeElement.textContent), '2');
    await assertUnmoved(screen, before, 'closed');
  });

  browserTest('a figure opens in place, and the way back from it leads to the line that was left', async (reader) => {
    const id = await reader.addPaper(citing);
    const device = await reader.device();
    await (await device.visit('library')).evaluate(async ([url, picture]) => fetch(url, { method: 'PUT', body: await (await fetch(picture)).blob() }), [`/api/papers/${id}/assets/fig-1`, PNG]);
    const screen = await device.open(id);
    const { page } = screen;
    const before = await readHere(screen);
    await figure(page).click();
    await until(() => card(page).locator('img').evaluate((img) => img.naturalWidth > 0), 'the picture is in the card');
    await assertUnmoved(screen, before, 'open');
    await card(page).getByRole('button', { name: 'Show it in the paper' }).click();
    await until(async () => Number((await screen.pageTop()).block?.match(/\d+/)?.[0]) !== Number(before.top.block?.match(/\d+/)?.[0]), 'the page goes to the figure');
    await screen.assertSpot(before.spot, 'at the figure');
    await page.getByRole('button', { name: 'Back to where you were' }).click();
    await until(async () => {
      const { block, part } = await screen.pageTop();
      return block === before.top.block && Math.abs(part - before.top.part) < 0.02;
    }, 'the page comes back');
    await screen.assertSpot(before.spot, 'back');
  });

  browserTest('a free one goes into the library and its project from the card, and one that is there is opened from it', async (reader) => {
    openArchives(reader, { pdf: await makePdf(TITLES.free) });
    await reader.addPaper((id) => shortPaper(id, { title: TITLES.closed, authors: 'E. Poe' }));
    const id = await reader.addPaper(citing);
    const screen = await (await reader.device({ desktop: true })).open(id);
    const { page } = screen;
    const before = await readHere(screen);
    await cite(page, 1).click();
    await card(page).getByRole('button', { name: /^Add/ }).click();
    await until(async () => (await libraryOf(reader)).includes(TITLES.free), 'it is in the library');
    await card(page).getByText('In your library').waitFor();
    await assertUnmoved(screen, before, 'added');

    await card(page).getByRole('button', { name: '2', exact: true }).click();
    await card(page).getByText('In your library').waitFor();
    assert.equal(await card(page).getByRole('button', { name: /PDF|My library/ }).count(), 0, 'it would be there twice');
  });

  browserTest('the stars come when they are asked for, once for the whole paper, and are still there next time', async (reader) => {
    openArchives(reader);
    const id = await reader.addPaper(citing);
    const device = await reader.device({ desktop: true });
    const screen = await device.open(id);
    const { page } = screen;
    const before = await readHere(screen);
    await cite(page, 1).click();
    await card(page).getByText('We looked at drops.').waitFor();
    assert.equal(reader.services.asked.length, 0, 'a tap alone costs nothing');
    const width = () => cite(page, 2).evaluate((el) => el.getBoundingClientRect().width);
    const wide = await width();
    await card(page).getByRole('button', { name: 'Star the key papers' }).click();
    await card(page).getByText('No star').waitFor();
    await card(page).getByRole('button', { name: /^2/ }).click();
    await card(page).getByText('Named the lipid raft').waitFor();
    const lineUnder = (n) => cite(page, n).evaluate((el) => getComputedStyle(el).textDecorationStyle + getComputedStyle(el).textDecorationLine);
    assert.deepEqual([await lineUnder(1), await lineUnder(2)], ['solidnone', 'doubleunderline']);
    assert.equal(await width(), wide);
    await assertUnmoved(screen, before, 'rated');

    await screen.reload();
    await cite(page, 2).waitFor();
    await until(async () => (await lineUnder(2)) === 'doubleunderline', 'the star is still in the text');
    await cite(page, 2).click();
    await card(page).getByText('Named the lipid raft').waitFor();
    assert.equal(reader.services.asked.length, 1, 'the AI was asked again');
  });

  browserTest('the list has the key papers first, and shows where the paper names one', async (reader) => {
    openArchives(reader);
    const screen = await (await reader.device()).open(await reader.addPaper(citing));
    const { page } = screen;
    const before = await readHere(screen);
    await page.getByRole('button', { name: /contents/i }).first().click();
    await page.getByRole('tab', { name: 'Refs' }).click();
    const rows = page.locator('.rf-row');
    assert.equal(await rows.count(), 3);
    await page.getByRole('button', { name: 'Star the key papers' }).click();
    await page.getByRole('button', { name: 'Key papers 1' }).click();
    await rows.getByText(TITLES.closed).click();
    await rows.getByText('Cited in 2 places here').waitFor();
    await rows.getByRole('button', { name: 'Show place 2 in the text' }).click();
    const second = page.locator('.rd-run[data-segment="60"] .rd-cite');
    await until(async () => {
      const box = (await second.count()) && (await second.boundingBox());
      return box && box.y > 60 && box.y < 600;
    }, 'the place is on the screen');
    await screen.assertSpot(before.spot, 'at the other place');
    await page.getByRole('button', { name: 'Back to where you were' }).click();
    await until(async () => (await screen.pageTop()).block === before.top.block, 'the page comes back');
    await screen.assertSpot(before.spot, 'back');
  });
});
