// Roadmaps: a list of papers becomes a way through them, which takes the reader from one paper to the next.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const TITLES = ['Drops of oil in water and wine', 'Rafts in the sea of lipids', 'Learned nets for drops and bubbles', 'On the shape of very small drops'];
const LIST = `# Four papers on drops

## Tier 1 — The Core
### #1 — The Review
Lee, K.; Wu, M. (2020). ${TITLES[0]}. Journal of Drops, 4(2), 10–20.
**Why #1:** Explains the **surface tension** $\\gamma$ of every drop.

### #2 — Rafts
Poe, E. (2001). ${TITLES[1]}. Journal of Drops, 3(1).

## Tier 2 — More
### #3 — Networks
Ray, A. (2019). ${TITLES[2]}. arXiv:1901.00001.

### #4 — Old
Kim, S. (1973). ${TITLES[3]}. Z. Drops, 1, 1.

**Sprint A — Only theory:** \`#4 → #1 → #2\`
`;
const RECORDS = [
  { source: 'MED', id: '1', doi: '10.1234/lee', title: `${TITLES[0]}.`, authorString: 'Lee K, Wu M.', journalTitle: 'J Drops', pubYear: '2020', citedByCount: 40, pmcid: 'PMC7', isOpenAccess: 'N' },
  { source: 'MED', id: '2', doi: '10.1234/poe', title: `${TITLES[1]}.`, authorString: 'Poe E, Vandermeersch LM, Featherstonehaugh AB, Papadopoulos QR, Okonkwo ST', journalTitle: 'J Drops', pubYear: '2001', citedByCount: 4100 },
];

function openArchives(reader) {
  const say = (data) => new Response(JSON.stringify(data));
  reader.services.outside = (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'www.ebi.ac.uk') return say({ resultList: { result: RECORDS.filter((r) => searchParams.get('query')?.includes(`AUTH:"${r.authorString.slice(0, 3)}"`)) } });
    if (hostname === 'api.crossref.org') return say({ message: pathname === '/works' ? { items: [] } : {} });
  };
}

const own = (title, authors = 'K. Lee') => (id) => shortPaper(id, { title, authors });
const makeRoadmap = (reader, more) => reader.api('roadmaps', { method: 'POST', body: { id: `${reader.id}-roadmap`, text: LIST, ...more } });
const now = (page) => page.locator('.rm-now .rm-card');
const row = (page, number) => page.locator(`#step-${number}`);
const isRead = (page, number) => row(page, number).locator('.rm-tick').getAttribute('aria-pressed');
const nowIs = (page, title) => until(async () => (await now(page).locator('h2').innerText()) === title, `${title} is the paper to read`);
const saved = async (reader) => (await reader.api('roadmaps')).roadmaps[0];
// Nothing stands out over the side of the screen. A phone then zooms out, so innerWidth grows along.
const assertFits = async (page) => {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.rm-card, .rm-tile')].filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.innerText)), []);
};
const openIt = (device, reader) => device.visit(`library/roadmap/${reader.id}-roadmap`);

browserTests('Roadmaps', () => {
  browserTest('a pasted list becomes a roadmap, with the first paper to read on top', async (reader) => {
    openArchives(reader);
    await reader.addPaper(own('Something else entirely'));
    const page = await (await reader.device()).visit('library');
    await page.getByRole('button', { name: 'Roadmaps', exact: true }).click();
    await page.getByText('No roadmaps yet').waitFor();
    await page.getByRole('button', { name: 'New roadmap' }).click();
    const make = page.getByRole('button', { name: 'Make roadmap' });
    assert.equal(await make.isDisabled(), true);
    await page.getByLabel('The list of papers').fill('Hello there, this is no list');
    await page.getByText('No papers were found in this text').waitFor();
    await page.getByLabel('The list of papers').fill(LIST);
    await page.getByText('4 papers in 2 parts').waitFor();
    assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Four papers on drops');
    await page.getByLabel('Name', { exact: true }).fill('All about drops');
    await make.click();
    await page.getByRole('heading', { name: 'All about drops' }).waitFor();
    await nowIs(page, TITLES[0]);
    assert.match(await now(page).innerText(), /Explains the surface tension/);
    assert.equal(await now(page).locator('.answer strong').innerText(), 'surface tension');
    assert.deepEqual(await page.locator('.rm-title > span:first-child').allInnerTexts(), TITLES);
    // What the archives say comes in by itself
    await row(page, 1).getByText('Free at PubMed Central').waitFor();
    await row(page, 2).getByText('PDF from the publisher').waitFor();
    await row(page, 4).getByText('Not found in the archives').waitFor();
    await page.goBack();
    await page.getByText('0 of 4 read').waitFor();
  });

  browserTest('papers are ticked off, skipped and taken back, and stay so', async (reader) => {
    await reader.addPaper(own(TITLES[0]));
    await makeRoadmap(reader);
    const device = await reader.device({ desktop: true });
    let page = await openIt(device, reader);
    await nowIs(page, TITLES[0]);
    // A paper of the library goes to its Read shelf, with the way on
    await now(page).getByRole('button', { name: 'Mark as read' }).click();
    const sheet = page.getByRole('dialog', { name: 'You finished this paper' });
    await sheet.getByText('Next on your roadmap, 2 of 4').waitFor();
    assert.match(await sheet.innerText(), new RegExp(TITLES[1]));
    await sheet.getByRole('button', { name: 'Done' }).click();
    await nowIs(page, TITLES[1]);
    assert.equal(await isRead(page, 1), 'true');
    assert.equal((await reader.api('papers?fields=summary')).papers[0].shelf, 'read');
    // One that is not in the library is ticked off here alone
    await now(page).getByRole('button', { name: 'Skip' }).click();
    await nowIs(page, TITLES[2]);
    await row(page, 3).locator('.rm-tick').click();
    await nowIs(page, TITLES[3]);
    await until(async () => (await saved(reader)).steps[2].done && (await saved(reader)).steps[1].isSkipped, 'it is saved');
    await page.reload();
    await nowIs(page, TITLES[3]);
    await page.getByText('2 of 4 read').waitFor();
    // Skipped ones come back at the end, and a tick can be taken back
    await row(page, 4).locator('.rm-tick').click();
    await nowIs(page, TITLES[1]);
    await row(page, 1).locator('.rm-tick').click();
    await nowIs(page, TITLES[0]);
    assert.equal(await isRead(page, 1), 'false');
    await until(async () => (await saved(reader)).steps[0].done === false, 'it is saved');
    page = await openIt(await reader.device(), reader);
    await nowIs(page, TITLES[0]);
    // On again, without the sheet, since its shelf says so already
    await row(page, 1).locator('.rm-tick').click();
    await nowIs(page, TITLES[1]);
    assert.equal(await page.getByRole('dialog').count(), 0);
  });

  browserTest('the arrows and the list show any paper, and a shorter way has its own order', async (reader) => {
    await makeRoadmap(reader);
    const device = await reader.device({ desktop: true });
    const page = await openIt(device, reader);
    await nowIs(page, TITLES[0]);
    await page.getByRole('button', { name: 'Paper after' }).click();
    await nowIs(page, TITLES[1]);
    await row(page, 4).locator('.rm-title').click();
    await nowIs(page, TITLES[3]);
    assert.equal(await page.getByRole('button', { name: 'Paper after' }).isDisabled(), true);
    await page.getByRole('button', { name: 'Go to next up' }).click();
    await nowIs(page, TITLES[0]);
    await page.getByRole('button', { name: 'Sprint A' }).click();
    await nowIs(page, TITLES[3]);
    assert.deepEqual(await page.locator('.rm-title > span:first-child').allInnerTexts(), [TITLES[3], TITLES[0], TITLES[1]]);
    await page.reload();
    await nowIs(page, TITLES[3]);
  });

  browserTest('a phone opens a paper in its place in the list, and is there again after reading it', async (reader) => {
    await reader.addPaper(own(TITLES[3], 'S. Kim'));
    await makeRoadmap(reader);
    const device = await reader.device();
    const page = await openIt(device, reader);
    await row(page, 4).locator('.rm-title').click();
    const card = row(page, 4).locator('.rm-card');
    await card.waitFor();
    await card.getByRole('button', { name: 'Open' }).scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    assert.ok(before > 100);
    await card.getByRole('button', { name: 'Open' }).click();
    await page.getByRole('button', { name: /Paper 4 of 4/ }).waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await card.waitFor();
    await until(async () => Math.abs((await page.evaluate(() => scrollY)) - before) < 5, 'the page is where it was');
    await page.goForward();
    await page.getByRole('button', { name: /Paper 4 of 4/ }).click();
    await page.getByRole('heading', { name: 'Four papers on drops' }).waitFor();
  });

  browserTest('PDFs that are dropped on it find their steps and go into its project', async (reader) => {
    await reader.addPaper(own('Something else entirely'));
    const { project } = await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-p`, name: 'Drops' } });
    await makeRoadmap(reader, { projectId: project.id });
    const page = await openIt(await reader.device({ desktop: true }), reader);
    await nowIs(page, TITLES[0]);
    const files = await Promise.all([TITLES[1], TITLES[0], 'Bread baking with yeast at home'].map(async (title, i) => ({ name: `file${i}.pdf`, data: (await makePdf(title)).toString('base64') })));
    await page.evaluate((files) => {
      const dataTransfer = new DataTransfer();
      for (const { name, data } of files) dataTransfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }));
      for (const type of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }, files);
    await page.getByText('It is not one of the papers in this list').waitFor({ timeout: 40_000 });
    await now(page).getByRole('button', { name: /^Listen/ }).waitFor();
    await until(async () => (await saved(reader)).steps.filter((s) => s.paperId).length === 2, 'two steps have their papers');
    const [{ paperIds }] = (await reader.api('projects')).projects;
    const { steps } = await saved(reader);
    assert.ok(paperIds.includes(steps[0].paperId) && paperIds.includes(steps[1].paperId));
    await page.goto(page.url().replace(/#.*/, `#/library/project/${project.id}`));
    await page.getByRole('button', { name: '0 of 4 read Four papers on drops' }).click();
    await nowIs(page, TITLES[0]);
  });

  browserTest('it can be renamed and deleted, and says so when a change is not saved', async (reader) => {
    await makeRoadmap(reader);
    const page = await openIt(await reader.device({ desktop: true }), reader);
    await nowIs(page, TITLES[0]);
    reader.services.refuses = (req) => req.method === 'PATCH';
    await row(page, 1).locator('.rm-tick').click();
    await page.getByText('That change to your roadmap could not be saved').waitFor();
    await nowIs(page, TITLES[0]);
    reader.services.refuses = () => false;
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Rename roadmap' }).click();
    await page.getByLabel('Roadmap name').fill('Drops');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('heading', { name: 'Drops', exact: true }).waitFor();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Delete roadmap' }).click();
    await page.getByText('No roadmaps yet').waitFor();
    assert.equal((await reader.api('roadmaps')).roadmaps.length, 0);
  });

  browserTest('it fits narrow phones, phones on their side and computers', async (reader) => {
    openArchives(reader);
    await reader.addPaper(own(TITLES[0]));
    await makeRoadmap(reader, { name: 'Papers on drops of dipalmitoylphosphatidylcholine-phosphatidylethanolamine' });
    for (const [desktop, size] of [[false, { width: 360, height: 700 }], [false, { width: 667, height: 375 }], [true, { width: 1280, height: 720 }]]) {
      const device = await reader.device({ desktop });
      const page = await openIt(device, reader);
      await page.setViewportSize(size);
      await nowIs(page, TITLES[0]);
      await assertFits(page);
      if (!desktop) {
        await row(page, 2).locator('.rm-title').click();
        await row(page, 2).locator('.rm-card').getByText('4100 citations').waitFor();
        await assertFits(page);
      }
      for (const other of ['library', 'library/roadmaps']) {
        await page.goto(page.url().replace(/#.*/, `#/${other}`));
        await page.getByText(/1 roadmap|0 of 4 read/).first().waitFor();
        await assertFits(page);
      }
    }
  });
});
