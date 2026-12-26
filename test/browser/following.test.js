// Following: journals and authors that the reader picks, and the ways from their articles into the library. The
// journals are real ones, their articles and authors are made up.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const JACS = 'Journal of the American Chemical Society';
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);
const CLOSED = 'How drops of honey settle in water';
const HERS = 'Honey on a warm spoon';
const ANNA = { name: 'Anna Muster', orcid: '0000-0001-2345-6789' };

const crossrefItem = (doi, title, { days = 1, journal = [JACS, '1520-5126'], ...more } = {}) => {
  const day = daysAgo(days);
  return {
    DOI: doi, title: [title], author: [{ given: 'Bert', family: 'Beispiel' }], created: { 'date-parts': [[day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()]] },
    'container-title': [journal[0]], ISSN: [journal[1]], type: 'journal-article', abstract: `${title}. ${'We watch drops for a long time. '.repeat(12)}`, ...more,
  };
};
const europeRecord = (doi, title, place, orcid) => ({
  doi, title, abstractText: 'We warm a spoon and wait for the honey to run. '.repeat(8), authorString: 'Muster A.', firstPublicationDate: daysAgo(3).toISOString().slice(0, 10),
  journalInfo: { journal: { title: 'Science' } },
  authorList: { author: [{ firstName: 'Anna', lastName: 'Muster', ...(orcid && { authorId: { type: 'ORCID', value: orcid } }), authorAffiliationDetailsList: { authorAffiliation: [{ affiliation: place }] } }] },
});

/** The archives, with one busy journal and two people of one name. With `hasCopy` the closed article is free elsewhere. */
function openArchives(reader, { hasCopy } = {}) {
  reader.services.outside = (address) => {
    const url = new URL(address);
    if (url.hostname === 'api.crossref.org') {
      const filter = url.searchParams.get('filter') ?? '';
      const busy = Array.from({ length: 30 }, (_, i) => crossrefItem(`10.1021/busy${i}`, `Busy work ${'abcdefghijklmnopqrstuvwxyzäöüß'[i]}`));
      return Response.json({ message: { items: filter.includes('issn:1520-5126') ? [crossrefItem('10.1021/closed', CLOSED, { days: 0 }), ...busy] : [] } });
    }
    if (url.hostname === 'www.ebi.ac.uk') {
      const query = url.searchParams.get('query');
      if (query.includes('DOI:"10.1021/closed"')) return Response.json({ resultList: { result: hasCopy ? [{ ...europeRecord('10.1021/closed', CLOSED, ''), source: 'MED', pmcid: 'PMC77' }] : [] } });
      const both = [europeRecord('10.1126/hers', HERS, 'University of Nordheim', ANNA.orcid), europeRecord('10.1126/other', 'Bread of another Anna', 'University of Suedheim')];
      return Response.json({ resultList: { result: /AUTH:|AUTHORID:/.test(query) ? both : [] } });
    }
    if (url.hostname === 'pmc-oa-opendata.s3.amazonaws.com' && hasCopy) return new Response('<Key>PMC77.1/PMC77.1.pdf</Key>');
    return undefined;
  };
}
const card = (page, title) => page.locator('.article').filter({ hasText: title });
const file = (buffer, name = 'main.pdf') => ({ name, mimeType: 'application/pdf', buffer });
const papersOf = async (reader) => (await reader.api('papers?fields=summary')).papers;
const followed = async (reader) => (await reader.api('following')).following;
const FOLLOWS_JACS = { following: { journals: [{ issn: '1520-5126', name: JACS, short: 'JACS' }], authors: [] } };

async function openFollowing(page) {
  await page.getByRole('button', { name: 'Following', exact: true }).click();
}
/** Home with one followed journal, and the card of its closed article */
async function openClosed(reader, options) {
  await reader.api('following', { method: 'PUT', body: FOLLOWS_JACS });
  const page = await (await reader.device(options)).visit();
  // The journal's own page is outside, and nothing here goes there
  await page.context().route('https://doi.org/**', (route) => route.fulfill({ body: 'The journal' }));
  await openFollowing(page);
  const closed = card(page, CLOSED);
  await closed.waitFor({ timeout: 30_000 });
  return { page, closed };
}

browserTests('Following', () => {
  browserTest('counts in For you too', async (reader) => {
    openArchives(reader);
    const anna = { name: ANNA.name, family: 'Muster', orcid: ANNA.orcid };
    await reader.api('following', { method: 'PUT', body: { following: { ...FOLLOWS_JACS.following, authors: [anna] } } });
    const page = await (await reader.device()).visit();
    await card(page, HERS).getByText('By Anna Muster').waitFor({ timeout: 30_000 });
    await card(page, CLOSED).getByText('New in a journal you follow').waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('button', { name: 'For you' }).getAttribute('aria-pressed'), 'true');
  });

  for (const desktop of [false, true]) {
    browserTest(`is filled by journals and authors that the reader picks, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      openArchives(reader);
      const device = await reader.device({ desktop });
      const page = await device.visit();
      await openFollowing(page);
      await page.getByRole('button', { name: 'Choose journals' }).click();
      const sheet = page.getByRole('dialog');
      await sheet.getByRole('searchbox').fill('jacs');
      await sheet.getByRole('button', { name: `Follow ${JACS}` }).click();
      await sheet.getByRole('button', { name: 'Authors', exact: true }).click();
      await sheet.getByRole('searchbox').fill('Anna Muster');
      await sheet.getByRole('button', { name: 'Search', exact: true }).click();
      // Two people have the name, and the place tells which is which
      const hers = sheet.locator('.follow-row').filter({ hasText: 'University of Nordheim' });
      await hers.waitFor();
      assert.equal(await sheet.locator('.follow-row').count(), 2);
      await hers.getByRole('button').click();
      await page.keyboard.press('Escape');

      await card(page, HERS).waitFor({ timeout: 30_000 });
      await card(page, CLOSED).waitFor({ timeout: 30_000 });
      assert.equal(await card(page, 'Bread of another Anna').count(), 0);
      const first = await page.locator('.article h3').allTextContents();
      assert.ok(first.indexOf(HERS) < 6, `the busy journal leaves room for her: ${first.join(', ')}`);
      assert.equal(await card(page, HERS).getByText('By Anna Muster').count(), 1);
      await page.getByRole('button', { name: 'Anna Muster', exact: true }).click();
      assert.deepEqual(await page.locator('.article h3').allTextContents(), [HERS]);

      await until(async () => (await followed(reader))?.authors.length === 1, 'both are saved');
      assert.deepEqual((await followed(reader)).journals, FOLLOWS_JACS.following.journals);
      // Another device has them too
      const other = await (await reader.device()).visit();
      await openFollowing(other);
      await other.getByRole('button', { name: 'JACS', exact: true }).click();
      await card(other, CLOSED).waitFor({ timeout: 30_000 });
      await other.getByRole('button', { name: 'Unfollow' }).click();
      await until(async () => (await followed(reader)).journals.length === 0, 'the journal is gone');
      assert.equal((await followed(reader)).authors.length, 1);
    });
  }

  browserTest('shows every journal in a section of its own, which loads as it comes near and can be followed', async (reader) => {
    openArchives(reader);
    const { outside } = reader.services;
    const asked = new Set();
    let isDown = false;
    reader.services.outside = (address) => {
      const issns = decodeURIComponent(address).match(/(?<=issn:)\d{4}-\d{3}[\dX]/gi) ?? [];
      for (const issn of issns) asked.add(issn);
      return isDown ? new Response('', { status: 500 }) : outside(address);
    };
    const page = await (await reader.device()).visit();
    await page.getByRole('button', { name: 'Journals', exact: true }).click();
    const section = (name) => page.getByRole('region', { name, exact: true });
    await section('Chemical Reviews').waitFor();
    await until(() => asked.has('1520-6890'), 'the first journals are asked for');
    await section('Chemical Reviews').getByText('Nothing new in this journal in the last month.').waitFor({ timeout: 30_000 });
    const factors = (await page.locator('.journal-impact').allTextContents()).map((text) => Number(text.match(/[\d.]+$/)[0]));
    assert.ok(factors.length > 150 && factors.every((f, i) => i === 0 || f <= factors[i - 1]), 'the highest impact factor comes first');
    assert.ok(!asked.has('1520-5126') && !asked.has('1437-2096'), 'those further down are not asked for yet');

    // The name leads to the journal's own website, beside the app
    const site = 'https://www.nature.com/natrevmats/';
    await page.context().route(site, (route) => route.fulfill({ contentType: 'text/html', body: '<title>The journal</title>' }));
    const [journal] = await Promise.all([page.context().waitForEvent('page'), section('Nature Reviews Materials').getByText('Nature Reviews Materials').click()]);
    await journal.waitForURL(site);
    await journal.close();
    assert.ok(await section('Nature Reviews Materials').isVisible());

    // Its first look is empty, and what comes after it still shows, however far down the page the reader is
    const jacs = section(JACS);
    await jacs.scrollIntoViewIfNeeded();
    const closed = card(jacs, CLOSED);
    await closed.waitFor({ timeout: 30_000 });
    assert.ok(await closed.getByRole('link', { name: 'Open at ACS' }).isVisible());
    assert.ok(await closed.getByRole('button', { name: 'Add the PDF' }).isVisible());
    assert.ok(!asked.has('1437-2096'), 'the last journal is still not asked for');
    assert.ok((await jacs.locator('.article').count()) < 10);
    await jacs.locator('ul').evaluate((row) => (row.scrollLeft = 1500));
    await until(async () => (await jacs.locator('.article').count()) > 10, 'older articles come with the row');

    await jacs.getByRole('button', { name: `Follow ${JACS}` }).click();
    await until(async () => (await followed(reader))?.journals[0]?.issn === '1520-5126', 'it is followed');

    // The way to another page and back leads to the same place
    const placeOf = () => jacs.evaluate((el) => [Math.round(el.getBoundingClientRect().top), Math.round(el.querySelector('ul')?.scrollLeft ?? -1)]);
    const before = await placeOf();
    await page.getByRole('button', { name: 'Library', exact: true }).last().click();
    await jacs.waitFor({ state: 'detached' });
    await page.goBack();
    await until(async () => String(await placeOf()) === String(before), 'the journal is where it was');

    await page.evaluate(() => window.scrollTo(0, 0));
    await openFollowing(page);
    await card(page, CLOSED).waitFor({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Journals', exact: true }).click();
    isDown = true;
    const last = section('Synlett');
    await last.scrollIntoViewIfNeeded();
    await last.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 60_000 });
    isDown = false;
    await last.getByRole('button', { name: 'Try again' }).click();
    await last.getByText('Nothing new in this journal').waitFor({ timeout: 60_000 });
  });

  browserTest('a journal that is not in the list can be looked for', async (reader) => {
    openArchives(reader);
    const { outside } = reader.services;
    reader.services.outside = (url) =>
      url.startsWith('https://api.crossref.org/journals?') ? Response.json({ message: { items: [{ title: 'Letters on Honey', ISSN: ['1234-5678'], publisher: 'Beekeepers' }] } }) : outside(url);
    const page = await (await reader.device()).visit();
    await openFollowing(page);
    await page.getByRole('button', { name: 'Choose journals' }).click();
    await page.getByRole('searchbox').fill('honey');
    await page.getByRole('button', { name: /^Look for “honey”/ }).click();
    await page.getByRole('button', { name: 'Follow Letters on Honey' }).click();
    await until(async () => (await followed(reader))?.journals[0]?.issn === '1234-5678', 'it is followed');
  });

  browserTest('the PDF of a closed article lands on its entry, with the right title and in the chosen project', async (reader) => {
    openArchives(reader);
    await reader.api('projects', { method: 'POST', body: { id: `${reader.id}-honey`, name: 'Honey' } });
    const { page, closed } = await openClosed(reader);
    assert.ok(await closed.locator('.article-abstract').isVisible(), 'the abstract is there to read');
    const [opened] = await Promise.all([page.waitForEvent('popup'), closed.getByRole('link', { name: 'Open at ACS' }).click()]);
    assert.equal(opened.url(), 'https://doi.org/10.1021/closed');
    await opened.close();
    await closed.getByText('Save its PDF there').waitFor();
    await closed.getByRole('combobox').selectOption({ label: 'Library and “Honey”' });

    // The file of another paper is asked about first
    const input = closed.locator('input[type=file]');
    await input.setInputFiles(file(await makePdf('Bread baking with yeast')));
    await closed.getByText('This PDF seems to be another paper').waitFor({ timeout: 30_000 });
    await closed.getByRole('button', { name: 'Leave it out' }).click();
    assert.equal((await papersOf(reader)).length, 0);

    await input.setInputFiles(file(await makePdf(CLOSED)));
    await closed.getByRole('button', { name: 'In your library' }).waitFor({ timeout: 30_000 });
    const [paper, ...none] = await papersOf(reader);
    assert.deepEqual([paper.title, none.length], [CLOSED, 0]);
    await until(async () => (await reader.api('projects')).projects[0].paperIds.includes(paper.id), 'it is in the project');
    // And after the next visit
    await page.reload();
    await openFollowing(page);
    await closed.getByRole('button', { name: 'In your library' }).click();
    await page.waitForURL(/#\/paper\//);
  });

  browserTest('a PDF dropped on the card of an article is that article’s', async (reader) => {
    openArchives(reader);
    const { page, closed } = await openClosed(reader, { desktop: true });
    const pdf = (await makePdf(CLOSED)).toString('base64');
    await closed.evaluate((card, text) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], 'ja6c00001.pdf', { type: 'application/pdf' }));
      const send = (type) => card.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
      send('dragover');
      setTimeout(() => send('drop'), 200);
    }, pdf);
    await closed.getByText('Drop its PDF here').waitFor();
    await closed.getByRole('button', { name: 'In your library' }).waitFor({ timeout: 30_000 });
    assert.equal(await closed.getByText('Drop its PDF here').count(), 0);
    assert.ok(!/#\/paper/.test(page.url()), 'the list stays open');
    assert.equal((await papersOf(reader)).length, 1);
  });

  browserTest('a closed article with a free copy is offered as one that opens here', async (reader) => {
    openArchives(reader, { hasCopy: true });
    const { closed } = await openClosed(reader);
    assert.equal(await closed.getByRole('button', { name: 'Add to queue' }).count(), 0);
    // Reading the abstract shows interest, and only then is a copy looked for
    await closed.locator('.article-abstract').click();
    await closed.getByText('There is a free copy in PubMed Central').waitFor();
    await closed.getByRole('button', { name: 'Add to queue' }).waitFor();
    assert.equal(await closed.getByRole('button', { name: 'Add the PDF' }).count(), 0);
  });

  browserTest('an article that is in the library already says so', async (reader) => {
    openArchives(reader);
    const id = await reader.addPaper((paper) => shortPaper(paper, { title: CLOSED }));
    const { page, closed } = await openClosed(reader);
    assert.equal(await closed.getByRole('link', { name: 'Open at ACS' }).count(), 0);
    await closed.getByRole('button', { name: 'In your library' }).click();
    await page.waitForURL(new RegExp(`#/paper/${id}`));
  });

  browserTest('fits a narrow phone and one on its side', async (reader) => {
    openArchives(reader);
    const { page, closed } = await openClosed(reader, { viewport: { width: 360, height: 640 } });
    for (const [width, height] of [[360, 640], [667, 375]]) {
      await page.setViewportSize({ width, height });
      const [open, add] = [await closed.getByRole('link', { name: 'Open at ACS' }).boundingBox(), await closed.getByRole('button', { name: 'Add the PDF' }).boundingBox()];
      assert.ok(Math.abs(open.y - add.y) < 2, `both are on one line at ${width}: ${JSON.stringify([open, add])}`);
      await page.getByRole('button', { name: 'Follow more' }).click();
      const row = page.locator('.follow-row').first();
      await page.getByRole('dialog').getByRole('button', { name: 'Journals', exact: true }).click();
      await row.waitFor();
      const button = await row.getByRole('button').boundingBox();
      assert.ok(button.x + button.width <= width, 'the button is on the screen');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.keyboard.press('Escape');
    }
  });
});
