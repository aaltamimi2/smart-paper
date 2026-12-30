// The map of a paper's references: ranked when the reader asks, picked and ticked off, and across on the roadmap.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { longPaper, shortPaper } from './support/paper.js';

const COUNT = 14;
const NAMES = ['Lee', 'Poe', 'Ray', 'Kim', 'Holm', 'Diaz', 'Okoro', 'Berg', 'Sato', 'Novak', 'Reyes', 'Lind', 'Marsh', 'Chen'];
const TITLES = [
  'How drops of oil float in still water',
  'Rafts in the sea of membrane lipids',
  'Learned nets that catch very small bubbles',
  'On the shape of a falling honey drop',
  'Why wine climbs the wall of its glass',
  'Counting the bubbles in a glass of beer',
  'Foam that lasts longer than the coffee',
  'Soap films on a square of thin wire',
  'The slow rain inside a closed bottle',
  'Milk and vinegar as a model of clouds',
  'Heat that moves a droplet over steel',
  'Salt crystals in a drying ocean spray',
  'Ink spreading through three kinds of paper',
  'What ants do with a drop of syrup',
];
const PAPER = 'Everything that is known about small drops';
/** The order that the AI answers with */
const ORDER = [5, 2, 9, 1];

/** A long paper that names each of its works once */
function citing(id, more) {
  const made = longPaper(id, { title: PAPER, authors: 'K. Lee', ...more });
  const prose = made.segments.filter((s) => s.type === 'prose').map((s) => s.index);
  return {
    ...made,
    segments: made.segments.map((s, i) => (prose.indexOf(i) >= 0 && prose.indexOf(i) < COUNT ? { ...s, displayText: `${s.displayText} Drops are round [${prose.indexOf(i) + 1}].` } : s)),
    unread: TITLES.map((title, i) => ({ kind: 'reference', text: `[${i + 1}] ${NAMES[i]} A. ${title}. J Mem ${2000 + i};1:2. doi:10.1234/w${i}`, afterSegmentIndex: made.segments.length - 1 })),
  };
}

/** The archives know all works, and each cites the one before it. `asked` counts the questions to the AI. */
function openServices(reader) {
  const say = (data) => new Response(JSON.stringify(data));
  const asked = { stars: 0, order: 0 };
  reader.services.answers = (messages) => {
    const isOrder = JSON.stringify(messages).includes('order in which');
    asked[isOrder ? 'order' : 'stars'] += 1;
    return isOrder ? JSON.stringify({ order: ORDER.map((n) => [n, `Shows why drop ${n} is round`]) }) : '{"stars": [[5, 2, "Named the drop"]]}';
  };
  reader.services.outside = (url) => {
    const { hostname, searchParams } = new URL(url);
    if (hostname === 'www.ebi.ac.uk') {
      const query = searchParams.get('query') ?? '';
      const records = TITLES.map((title, i) => ({ source: 'MED', id: String(i + 1), doi: `10.1234/w${i}`, title: `${title}.`, authorString: `${NAMES[i]} A.`, journalTitle: 'J Mem', pubYear: String(2000 + i), citedByCount: 4100 }));
      return say({ resultList: { result: records.filter((r) => query.includes(`"${r.doi}"`)) } });
    }
    if (hostname === 'api.crossref.org') {
      const filter = (searchParams.get('filter') ?? '').split(',');
      const items = TITLES.flatMap((_, i) => (i && filter.includes(`doi:10.1234/w${i}`) ? [{ DOI: `10.1234/w${i}`, reference: [{ DOI: `10.1234/w${i - 1}` }] }] : []));
      return say({ message: { items: searchParams.get('select') === 'DOI,reference' ? items : [] } });
    }
  };
  return asked;
}

const LIST = `# Two papers on drops\n\nLee, K. (2020). ${PAPER}. J Mem, 4, 2.\n\nPoe, E. (2001). Another thing that nobody has read. J Mem, 3, 1.\n`;
const makeRoadmap = (reader) => reader.api('roadmaps', { method: 'POST', body: { id: `${reader.id}-roadmap`, text: LIST } });
const titlesIn = (page) => page.locator('.rx-title').allInnerTexts();
const row = (page, n) => page.locator(`#ref-${n - 1}`);
const pick = (page, n) => row(page, n).locator('.rx-pick').click();
const work = (page, n) => page.locator(`.rx-work[data-ref="${n - 1}"]`);
const card = (page) => page.locator('.rx-about');
const savedPicks = async (reader) => (await reader.api('picks')).picks;
const visitMap = async (device, id) => {
  const page = await device.visit(`paper/${id}/references`);
  await page.locator('.rx-map svg').first().waitFor();
  return page;
};
async function rank(page) {
  await page.getByRole('button', { name: 'Rank by importance' }).click();
  await page.getByText('Ranked by AI').waitFor({ timeout: 40_000 });
}

browserTests('The map of references', () => {
  browserTest('it opens from the paper, asks the AI for nothing by itself, and ranks once when told to', async (reader) => {
    const asked = openServices(reader);
    const id = await reader.addPaper(citing);
    const page = await (await reader.device({ desktop: true })).visit(`paper/${id}`);
    await page.getByRole('button', { name: /^References 14/ }).click();
    await card(page).getByRole('heading', { name: TITLES[0] }).waitFor();
    assert.equal(await page.locator('.rx-work').count(), COUNT);
    await page.getByText('about 1 cent of AI credit').waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(asked, { stars: 0, order: 0 });

    await rank(page);
    assert.deepEqual(asked, { stars: 1, order: 1 });
    assert.deepEqual((await titlesIn(page)).slice(0, 4), ORDER.map((n) => TITLES[n - 1]));
    await card(page).getByRole('heading', { name: TITLES[4] }).waitFor();
    await card(page).getByText('Shows why drop 5 is round').waitFor();
    await card(page).getByText('Of the other references here, it cites 1 and is cited by 1.').waitFor();
    await page.getByRole('button', { name: 'As cited' }).click();
    assert.deepEqual(await titlesIn(page), TITLES);
    await page.reload();
    await page.getByText('Ranked by AI').waitFor();
    assert.deepEqual(await titlesIn(page), TITLES, 'the order that was chosen last');
    assert.equal(await page.getByRole('button', { name: 'Rank by importance' }).count(), 0);
    // Again only after a question that names the price
    page.once('dialog', (d) => (assert.match(d.message(), /about 1 cent/), d.dismiss()));
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Rank again' }).click();
    assert.deepEqual(asked, { stars: 1, order: 1 });
  });

  browserTest('works are picked and ticked off, and run across under their paper on the roadmap', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    await makeRoadmap(reader);
    const device = await reader.device({ desktop: true });
    let page = await visitMap(device, id);
    await rank(page);
    for (const n of [2, 5, 7]) await pick(page, n);
    await page.getByText('0 of 3 picked references read').waitFor();
    await card(page).getByText('Next up').waitFor();
    assert.equal(await card(page).locator('h3').innerText(), TITLES[4]);
    await row(page, 5).locator('.rm-tick').click();
    await page.getByText('1 of 3 picked references read').waitFor();
    assert.equal(await card(page).locator('h3').innerText(), TITLES[1], 'the next one by importance');
    assert.match(await work(page, 5).getAttribute('class'), /is-done/);
    await page.getByRole('button', { name: 'Picked 3' }).click();
    assert.deepEqual(await titlesIn(page), [5, 2, 7].map((n) => TITLES[n - 1]));
    await until(async () => (await savedPicks(reader)).filter((p) => p.done).length === 1, 'it is saved');

    page = await device.visit(`library/roadmap/${reader.id}-roadmap`);
    await page.getByText('0 of 2 read · 1 of 3 picked references').waitFor();
    const branch = page.locator('#step-1 .rm-branch');
    assert.deepEqual(await branch.locator('li > button > span:last-child').allInnerTexts(), ['Holm 2004', 'Poe 2001', 'Okoro 2006', 'See all']);
    assert.equal(await page.locator('#step-2 .rm-branch').count(), 0);
    await branch.getByText('Okoro 2006').click();
    await card(page).getByRole('heading', { name: TITLES[6] }).waitFor();
    await card(page).getByRole('button', { name: 'Picked' }).click();
    await page.getByText('1 of 2 picked references read').waitFor();
    await until(async () => (await savedPicks(reader)).length === 2, 'it was let go');
  });

  browserTest('a tap on the map chooses the nearest work, and the map follows the arrows when it is zoomed', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    for (const desktop of [true, false]) {
      const page = await visitMap(await reader.device({ desktop }), id);
      await page.locator('.rx-map').scrollIntoViewIfNeeded();
      const at = await work(page, 9).locator('circle').last().boundingBox();
      const point = [at.x + at.width / 2 + 6, at.y + at.height / 2 + 6];
      await (desktop ? page.mouse.click(...point) : page.touchscreen.tap(...point));
      await card(page).getByRole('heading', { name: TITLES[8] }).waitFor();
      for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
      for (let i = 0; i < 4; i++) {
        await page.getByRole('button', { name: 'Reference before' }).click();
        const isInSight = () =>
          page.evaluate(() => {
            const [map, dot] = ['.rx-map svg', '.rx-work.is-chosen'].map((s) => document.querySelector(s).getBoundingClientRect());
            return dot.left >= map.left && dot.right <= map.right && dot.top >= map.top && dot.bottom <= map.bottom;
          });
        await until(isInSight, 'the chosen work is on the map');
      }
      assert.equal(await page.locator('.rx-work').count(), COUNT);
    }
  });

  browserTest('a pick that can’t be saved goes back and says so', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    const page = await visitMap(await reader.device({ desktop: true }), id);
    await pick(page, 3);
    await until(async () => (await savedPicks(reader)).length === 1, 'the first is saved');
    reader.services.refuses = (req) => req.method === 'PATCH';
    await pick(page, 4);
    await page.getByText('That change to your references could not be saved').waitFor();
    await page.getByRole('button', { name: 'Picked 1' }).waitFor();
    assert.equal(await row(page, 3).locator('.rx-pick').getAttribute('aria-pressed'), 'true');
    assert.equal(await row(page, 4).locator('.rx-pick').getAttribute('aria-pressed'), 'false');
  });

  browserTest('a ranking that fails says so, and can be tried again', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    reader.services.aiRefuses = 402;
    const page = await visitMap(await reader.device({ desktop: true }), id);
    await page.getByRole('button', { name: 'Rank by importance' }).click();
    await page.getByText('no credit left').waitFor({ timeout: 40_000 });
    reader.services.aiRefuses = 0;
    await rank(page);
  });

  browserTest('a work that the library has leads to its own references, and a finished paper to its own', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    await reader.addPaper((own) => citing(own, { title: TITLES[1], authors: 'A. Poe' }));
    await reader.addPaper((own) => shortPaper(own, { title: TITLES[2], authors: 'A. Ray' }));
    const page = await visitMap(await reader.device({ desktop: true }), id);
    await row(page, 3).locator('.rm-title').click();
    await card(page).getByRole('button', { name: 'In your library' }).waitFor();
    assert.equal(await card(page).getByRole('button', { name: 'Its references' }).count(), 0, 'it has none');
    // Ticking it off moves the paper itself to the Read shelf
    await row(page, 2).locator('.rm-tick').click();
    const sheet = page.getByRole('dialog', { name: 'You finished this paper' });
    await sheet.getByRole('button', { name: 'Read on in its references' }).click();
    await page.getByRole('button', { name: TITLES[1], exact: true }).waitFor();
    await page.goBack();
    await page.getByText('1 of 1 picked references read').waitFor();
    await row(page, 2).locator('.rm-title').click();
    await card(page).getByRole('button', { name: 'Its references' }).click();
    await page.getByRole('button', { name: TITLES[1], exact: true }).waitFor();
  });

  browserTest('a PDF that is dropped on the page goes to its reference, and the page stays', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    const page = await visitMap(await reader.device({ desktop: true }), id);
    await rank(page);
    const drop = async (pdf, name = 'main.pdf') => {
      await page.evaluate(({ data, name }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }));
        for (const type of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
      }, { data: Buffer.from(pdf).toString('base64'), name });
    };
    const choose = async (n) => {
      await row(page, n).locator('.rm-title').click();
      await card(page).getByRole('heading', { name: TITLES[n - 1] }).waitFor();
    };
    const isOwned = (n) => row(page, n).getByText('In your library').waitFor({ timeout: 40_000 });
    const library = async () => (await reader.api('papers?fields=summary')).papers.map((p) => p.title);
    const stays = () => assert.match(page.url(), /\/references$/);

    // The one that is open
    await choose(3);
    await drop(await makePdf(TITLES[2]));
    await isOwned(3);
    await card(page).getByRole('button', { name: 'In your library' }).waitFor();
    stays();
    // Another one of the list
    await choose(4);
    await drop(await makePdf(TITLES[6]));
    await isOwned(7);
    stays();
    // One that can't be told from its text is what the reader says
    await choose(5);
    await drop(await makePdf('Baking bread with yeast at home'));
    await card(page).getByText('This PDF seems to be another paper').waitFor({ timeout: 40_000 });
    await card(page).getByRole('button', { name: 'It is this one' }).click();
    await isOwned(5);
    // With nothing to go to it is added all the same
    await drop(await makePdf('Growing tomatoes on a small balcony'), 'tomatoes.pdf');
    await page.getByText('tomatoes.pdf').waitFor();
    await page.getByText('Added to your library.').waitFor({ timeout: 40_000 });
    stays();
    assert.deepEqual((await library()).toSorted(), [PAPER, TITLES[2], TITLES[4], TITLES[6], 'Growing tomatoes on a small balcony'].toSorted());
  });

  browserTest('a scan in the library whose title was read wrong is known by its first page', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    await reader.addPaper((own) => {
      const made = shortPaper(own, { title: 'Jornal of Dr0ps, 41 (1975) 2-9', authors: 'ALAN KIM, BETTY POE' });
      const first = ['JD 1234', `${TITLES[3].toUpperCase()} ALAN KIM and BETTY POE* Department of Drops (Received March 3rd, 1974)`];
      return { ...made, segments: made.segments.map((s, i) => (first[i] ? { ...s, displayText: first[i] } : s)) };
    });
    const page = await visitMap(await reader.device({ desktop: true }), id);
    await row(page, 4).locator('.rm-title').click();
    await card(page).getByRole('heading', { name: TITLES[3] }).waitFor();
    await card(page).getByRole('button', { name: 'In your library' }).waitFor();
    assert.equal(await card(page).getByRole('button', { name: 'Add the PDF' }).count(), 0);
    assert.match(await row(page, 4).getAttribute('class'), /is-owned/);
    assert.match(await work(page, 4).getAttribute('class'), /is-owned/);
    // It is read from here, and going back leads here again
    await card(page).getByRole('button', { name: 'Read now' }).click();
    await page.locator('.rd-run').first().waitFor();
    assert.match(page.url(), /\/read$/);
    await page.goBack();
    await card(page).getByRole('heading', { name: TITLES[3] }).waitFor();
  });

  browserTest('while reading, a tapped reference is picked beside its line', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    const screen = await (await reader.device({ desktop: true })).open(id);
    const { page } = screen;
    await page.locator('.rd-cite[data-refs="0"]').first().click();
    const beside = page.locator('.rf-card');
    await beside.getByRole('button', { name: 'Pick to read' }).click();
    await beside.getByRole('button', { name: 'Picked' }).waitFor();
    await until(async () => (await savedPicks(reader)).length === 1, 'it is saved');
  });

  browserTest('it fits narrow phones, phones on their side and computers', async (reader) => {
    openServices(reader);
    const id = await reader.addPaper(citing);
    await makeRoadmap(reader);
    await reader.api(`papers/${id}/references/picks`, { method: 'PATCH', body: { keys: (await keysOf(id)).slice(0, 9) } });
    for (const [desktop, size] of [[false, { width: 360, height: 700 }], [false, { width: 667, height: 375 }], [true, { width: 1280, height: 720 }]]) {
      const page = await visitMap(await reader.device({ desktop }), id);
      await page.setViewportSize(size);
      const assertFits = async (what) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), size.width, `${what} at ${size.width}`);
      await page.getByText('0 of 9 picked references read').waitFor();
      await assertFits('the map');
      if (!desktop) {
        await row(page, 2).locator('.rm-title').click();
        await row(page, 2).locator('.rm-card').getByRole('button', { name: 'Mark as read' }).waitFor();
        await assertFits('an open row');
      }
      await page.goto(page.url().replace(/#.*/, `#/library/roadmap/${reader.id}-roadmap`));
      await page.locator('.rm-branch').waitFor();
      await assertFits('the roadmap');
    }
  });
});

/** The keys of a paper's references, as the app makes them */
async function keysOf(id) {
  const { keyOf, referencesOf } = await import('../../src/lib/references/cited.ts');
  return referencesOf(citing(id)).map(keyOf);
}
