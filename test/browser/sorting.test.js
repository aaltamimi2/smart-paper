// The library and projects sorted by when papers were added, opened and published.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const DAY_MS = 86_400_000;
const NOW = Date.now();
const daysAgo = (days) => NOW - days * DAY_MS;

const titles = (page, list = '.paper-tile') => page.locator(`${list} h3`).allInnerTexts();
const sortBy = (page, label) => page.getByLabel('Sort by').selectOption({ label });
const paperOf = async (reader, id) => (await reader.api('papers?fields=summary')).papers.find((p) => p.id === id);

/** Three papers whose order differs by each date. Only the first two were ever opened. */
async function fillLibrary(reader) {
  const add = (title, addedDaysAgo, more) => reader.addPaper(shortPaper, { title, createdAt: daysAgo(addedDaysAgo), publishedOn: '', ...more });
  const lipids = await add('Lipids', 1, { publishedOn: '2019-03-02' });
  const proteins = await add('Proteins', 9, { publishedOn: '2024' });
  const honey = await add('Honey', 5);
  await reader.api(`papers/${lipids}/reading`, { method: 'PATCH', body: { patch: { openedAt: daysAgo(1) } } });
  // Read before openings were kept
  await reader.api(`papers/${proteins}/progress`, { method: 'PATCH', body: { position: { segmentIndex: 1, word: 2, at: daysAgo(0.5) } } });
  return { lipids, proteins, honey };
}

browserTests('Sorting', () => {
  for (const desktop of [false, true]) {
    browserTest(`the full library, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const { honey } = await fillLibrary(reader);
      const page = await (await reader.device({ desktop })).visit('library');
      await page.getByLabel('Sort by').waitFor();
      assert.deepEqual(await titles(page), ['Lipids', 'Honey', 'Proteins'], 'last added first');

      await sortBy(page, 'Last opened');
      assert.deepEqual(await titles(page), ['Proteins', 'Lipids', 'Honey']);
      await page.getByText('No opening date').waitFor();

      await sortBy(page, 'Date published');
      assert.deepEqual(await titles(page), ['Proteins', 'Lipids', 'Honey']);
      await page.getByText('Published Mar 2, 2019').waitFor();
      await page.getByRole('button', { name: 'Newest first' }).click();
      assert.deepEqual(await titles(page), ['Lipids', 'Proteins', 'Honey'], 'one without a date stays last');

      // It is still sorted like this on the next visit, and in a search
      await page.reload();
      await page.getByLabel('Sort by').waitFor();
      assert.deepEqual(await titles(page), ['Lipids', 'Proteins', 'Honey']);
      await page.getByRole('button', { name: 'Oldest first' }).click();

      // Opening a paper counts, also without playing it
      await sortBy(page, 'Last opened');
      await page.getByRole('button', { name: 'Honey', exact: true }).click();
      await page.getByRole('heading', { name: 'Honey' }).waitFor();
      await until(async () => (await paperOf(reader, honey)).openedAt >= NOW, 'the library knows that it was opened');
      await page.goBack();
      await page.getByLabel('Sort by').waitFor();
      assert.deepEqual(await titles(page), ['Honey', 'Proteins', 'Lipids']);
      const isTooWide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(isTooWide, false, 'the page can be pushed sideways');
    });
  }

  browserTest('a project, with the days its papers were put in', async (reader) => {
    const { lipids, proteins, honey } = await fillLibrary(reader);
    const inProject = async (id, name, papers) => {
      await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-${id}`, name } });
      for (const paper of papers) {
        await reader.api(`projects/${reader.id}-${id}/papers/${paper}`, { method: 'PUT' });
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    await inProject('a', 'Membranes', [proteins, lipids, honey]);
    await inProject('b', 'Drops', [honey]);
    const page = await (await reader.device()).visit('library/projects');
    await page.getByLabel('Sort by').waitFor();
    const names = () => page.locator('.shelf-tile .cover-link').allInnerTexts();
    assert.deepEqual(await names(), ['Drops', 'Membranes'], 'last changed first');
    await sortBy(page, 'Last opened');
    assert.deepEqual(await names(), ['Membranes', 'Drops']);

    await page.getByRole('button', { name: 'Membranes' }).click();
    await page.locator('.project-row').first().waitFor();
    assert.deepEqual(await titles(page, '.project-row'), ['Honey', 'Lipids', 'Proteins']);
    await sortBy(page, 'Date published');
    assert.deepEqual(await titles(page, '.project-row'), ['Proteins', 'Lipids', 'Honey']);
    await sortBy(page, 'Last opened');
    assert.deepEqual(await titles(page, '.project-row'), ['Proteins', 'Lipids', 'Honey']);
  });

  browserTest('papers from before find out when they were published', async (reader) => {
    const works = {
      '10.1000/own.1': { title: ['Slow drops of honey in cold water'], published: { 'date-parts': [[2021, 4]] } },
      '10.1000/other.2': { title: ['Fast rivers of milk under warm bridges'], published: { 'date-parts': [[2011, 1, 5]] } },
    };
    reader.services.outside = (url) => {
      const doi = url.startsWith('https://api.crossref.org/works/') && decodeURIComponent(url.split('/works/')[1]);
      if (doi) return works[doi] ? Response.json({ message: works[doi] }) : new Response('', { status: 404 });
      if (url.startsWith('https://arxiv.org/abs/2501.10001')) {
        return new Response('<meta name="citation_title" content="Arxiv one" /><meta name="citation_author" content="Author, A." /><meta name="citation_date" content="2025/01/17" />ltx_document');
      }
    };
    const noted = (doi) => (id) => {
      const paper = shortPaper(id);
      return { ...paper, unread: [{ afterSegmentIndex: 2, kind: 'prose', text: `Supporting Information: https://doi.org/${doi}.` }] };
    };
    const own = await reader.addPaper((id) => ({ ...noted('10.1000/own.1')(id), title: 'Slow drops of honey in cold water' }));
    const other = await reader.addPaper((id) => ({ ...noted('10.1000/other.2')(id), title: 'Quiet stones on the bed of a lake' }));
    const arxiv = await reader.addPaper(shortPaper, { sourceType: 'arxiv', sourceRef: '2501.10001v1', title: 'Arxiv one' });
    const page = await (await reader.device({ desktop: true })).visit('library');
    await sortBy(page, 'Date published');
    await page.getByText('Published Jan 2025').waitFor();
    await page.getByText('Published Jan 17, 2025').waitFor({ timeout: 30_000 });
    await page.getByText('Published Apr 2021').waitFor();
    await until(async () => (await paperOf(reader, other)).publishedOn === '', 'the date of another paper is not taken');
    assert.equal((await paperOf(reader, own)).publishedOn, '2021-04');
    assert.equal((await paperOf(reader, arxiv)).publishedOn, '2025-01-17');
    await page.getByRole('button', { name: 'Slow drops of honey in cold water', exact: true }).click();
    await page.getByText('PDF, published Apr 2021').waitFor();
  });

  browserTest('a PDF that names its DOI is saved with its date', async (reader) => {
    const title = 'Slow drops of honey in cold water';
    reader.services.outside = (url) =>
      url === 'https://api.crossref.org/works/10.1000%2Fown.1' ? Response.json({ message: { title: [title], published: { 'date-parts': [[2021, 4, 9]] } } }) : undefined;
    const page = await (await reader.device()).visit();
    await page.getByRole('button', { name: /^add/i }).first().click();
    const buffer = await makePdf(title, 'Received 1 March 2021. https://doi.org/10.1000/own.1');
    await page.setInputFiles('#paper-file-input', { name: 'main.pdf', mimeType: 'application/pdf', buffer });
    await page.getByText('PDF, published Apr 9, 2021').waitFor({ timeout: 30_000 });
    const [paper] = await until(async () => {
      const { papers } = await reader.api('papers?fields=summary');
      return papers[0]?.openedAt && papers;
    }, 'it is in the library, and counts as opened');
    assert.equal(paper.publishedOn, '2021-04-09');
  });
});
