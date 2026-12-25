// A paper that an older version of the app read, and that is read again from its file. Whatever happens, the reader
// is at the same word afterwards, and their notes are on the same words.

import assert from 'node:assert/strict';
import { READING_VERSION } from '../../src/lib/again/version.ts';
import { browserTest, browserTests, makePdf, makeTextPdf, until } from './support/app.js';

const TITLE = 'How honey settles in cold water';
const SUBJECTS = ['honey', 'syrup', 'glycerol', 'molasses', 'treacle', 'nectar', 'caramel', 'agave', 'maple sap', 'corn starch', 'olive oil', 'beeswax'];
const PLACES = ['a tall glass', 'the cold room', 'an open beaker', 'a sealed jar', 'the wide basin', 'a narrow tube', 'the steel tank'];
/** Sentence `i` of the paper, which no other sentence is like */
const sentence = (i) =>
  `Sample ${i + 11} was made of ${SUBJECTS[i % 12]} and was left standing in ${PLACES[i % 7]} for ${i * 3 + 2} hours until ${SUBJECTS[(i * 5 + 3) % 12]} rose past the mark at ${i + 40} millimetres.`;
const PARAGRAPHS = Array.from({ length: 16 }, (_, p) => [0, 1, 2].map((s) => sentence(p * 3 + s)));

const pdf = await makeTextPdf(TITLE, ['# 1 Introduction', ...PARAGRAPHS.slice(0, 8).map((p) => p.join(' ')), '# 2 Results', ...PARAGRAPHS.slice(8).map((p) => p.join(' '))]);

/** The paper as an old version read it: broken in other places, with a line of the journal in it and a wrong number */
function oldPaper(id, more) {
  const text = PARAGRAPHS.map((p) => p.join(' '));
  text[2] = text[2].replace('hours', 'h0urs');
  const broken = text.flatMap((t) => [t.slice(0, t.indexOf(' ', 90)), t.slice(t.indexOf(' ', 90) + 1)]);
  broken.splice(7, 0, 'Downloaded by a reader on the third of May');
  const segments = broken.map((t, index) => ({
    id: `seg_${index}`, index, chapterId: 'c', chapterTitle: 'Introduction', type: 'prose', pageNumber: 1, displayText: t, spokenText: t, estimatedDurationMs: t.split(' ').length * 385,
  }));
  return {
    id, title: 'honey_v2_final', authors: '', venue: '', abstract: '', sourceType: 'pdf', sourceRef: 'honey.pdf', pageCount: 4, status: 'ready', mathMode: 'professor', figureInterludes: false,
    chapters: [{ id: 'c', title: 'Introduction', startSegmentIndex: 0, endSegmentIndex: segments.length - 1 }], symbolRegistry: [], pronunciationGlossary: [], segments, unread: [],
    estimatedDurationMs: 1, progressSegmentIndex: 0, createdAt: 1, updatedAt: 1, ...more,
  };
}

async function setUp(reader, { isKept = true, more } = {}) {
  const paper = await reader.addPaper(oldPaper, more);
  const device = await reader.device();
  const page = await device.visit(`paper/${paper}`);
  if (isKept) {
    const answer = await device.context.request.put(`${new URL(page.url()).origin}/api/papers/${paper}/original`, { data: pdf, headers: { 'content-type': 'application/pdf' } });
    assert(answer.ok(), 'the file is kept');
  }
  return { paper, device, page };
}

const offer = (page) => page.getByRole('button', { name: 'Read again', exact: true });
const isDone = (page) => page.getByText('This paper has been read again.').waitFor({ timeout: 60_000 });
const readAgain = async (page) => {
  await offer(page).click();
  await isDone(page);
};
const editionOf = async (reader, paper) => (await reader.api(`papers?ids=${paper}`)).papers[0].edition ?? 1;

/** The marked word and those after it, and how many words of the paper come before it */
const wordsAt = (screen, count = 6) =>
  screen.page.evaluate((count) => {
    const all = [...document.querySelectorAll('.rd-run [data-w]')];
    const at = all.findIndex((w) => w.classList.contains('is-word'));
    return all.slice(at, at + count).map((w) => w.textContent.trim()).join(' ');
  }, count);
const isAtWords = (screen, words, message) =>
  until(async () => (await wordsAt(screen)) === words, message).catch(async (err) => {
    throw new Error(`${err.message}: “${words}”, but the page is at “${await wordsAt(screen)}”`);
  });

/** Listens from a passage for a moment and answers the words at which it was paused */
async function listenFrom(reader, screen, passage, ms = 2300) {
  await screen.tapSentence(passage);
  await screen.wait(ms);
  await screen.pause();
  await reader.waitUntilSaved(screen.paperId, await screen.spot());
  return wordsAt(screen);
}

const openPaper = async (device, paper) => Object.assign(await device.open(paper), { paperId: paper });

browserTests('Reading a paper again', () => {
  browserTest('the paper is at the same word, with its notes on the same words', async (reader) => {
    const { paper, device, page } = await setUp(reader);
    await reader.addNote(paper, 'On words that were broken over two passages', { passage: 20, from: 1, to: 4 });
    await reader.addNote(paper, 'On the line of the journal', { passage: 7, from: 0, to: 3 });
    await reader.api(`papers/${paper}/reading`, { method: 'PATCH', body: { patch: { shelf: 'reading', rating: 4, tags: ['sticky'] } } });
    const noted = PARAGRAPHS.map((p) => p.join(' ')).flatMap((t) => [t.slice(0, t.indexOf(' ', 90)), t.slice(t.indexOf(' ', 90) + 1)])[19].split(' ').slice(1, 5).join(' ');
    let screen = await openPaper(device, paper);
    const words = await listenFrom(reader, screen, 17);
    await screen.close();

    await page.reload();
    await offer(page).click();
    await page.getByText('You can go on reading.').waitFor();
    await isDone(page);
    assert.match(await page.locator('.read-again').textContent(), /The words of 1 note could not be found again/);
    assert.equal(await page.locator('h1').textContent(), TITLE);
    assert.equal(await offer(page).count(), 0);

    screen = await openPaper(device, paper);
    await isAtWords(screen, words, 'the paper is at the same words');
    await screen.assertVisible('the spot is on the screen');
    const marked = await screen.page.locator('.rd-run [data-note]').allTextContents();
    assert.equal(marked.join(' ').replace(/\s+/g, ' ').trim(), noted, 'the note stands on its words');
    const { notes } = await reader.api(`papers/${paper}/notebook`);
    const { segments, shelf, rating, tags } = (await reader.api(`papers?ids=${paper}`)).papers[0];
    const [segment, from] = notes[0].place.from;
    assert.equal(segments[segment].displayText.split(' ').slice(from, notes[0].place.to[1] + 1).join(' '), noted);
    assert.equal(notes[1].place, undefined);
    assert.deepEqual([shelf, rating, tags], ['reading', 4, ['sticky']]);
    const { assets } = await reader.api(`papers/${paper}/assets`);
    assert.deepEqual(Object.keys(assets), ['page_1_e2'], 'the page on its cover is kept, and no other');
    assert.deepEqual([...new Set(segments.flatMap((s) => s.pageAssetKey ?? []))], ['page_1_e2']);

    // And it goes on from there, also after closing the app
    await screen.play();
    await screen.wait(1500);
    await screen.pause();
    const later = await wordsAt(screen);
    assert.notEqual(later, words);
    await screen.reload();
    await isAtWords(screen, later, 'the paper is where it was closed');
  });

  browserTest('the voice goes on where it was', async (reader) => {
    const { paper, device } = await setUp(reader);
    const screen = await openPaper(device, paper);
    await screen.tapSentence(13);
    await screen.wait(1200);
    await screen.page.evaluate((id) => (location.hash = `#/paper/${id}`), paper);
    const said = () => screen.page.evaluate(() => window.testSaid.map((s) => s.text));
    await readAgain(screen.page);
    const before = (await said()).length;
    await until(async () => (await said()).length > before + 3, 'the voice goes on');
    const list = await said();
    await screen.page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await screen.ready();
    await screen.pause();
    // It said the paper on in order: no sentence twice from its start, and none left out
    const numbers = list.flatMap((t) => t.match(/Sample \d+/g) ?? []).map((t) => Number(t.slice(7)));
    const order = [...new Set(numbers)];
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `in order: ${order}`);
    assert.equal(order.at(-1) - order[0], order.length - 1, `none left out: ${order}`);
  });

  browserTest('another device goes to the new text at a pause, and stays at its word', async (reader) => {
    const { paper, page } = await setUp(reader);
    const other = await openPaper(await reader.device({ desktop: true }), paper);
    const words = await listenFrom(reader, other, 22);
    await page.reload();
    await readAgain(page);
    await other.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until(async () => (await other.page.locator('.rd-run').allTextContents()).every((t) => !t.includes('Downloaded by')), 'the new text is open');
    await isAtWords(other, words, 'the other device is at the same words');
  });

  browserTest('another device that is playing is not interrupted', async (reader) => {
    const { paper, page } = await setUp(reader);
    const other = await openPaper(await reader.device({ desktop: true }), paper);
    await page.reload();
    await other.tapSentence(24);
    await readAgain(page);
    await other.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await other.wait(3000);
    assert(await other.isPlaying(), 'it still plays');
    assert((await other.page.locator('.rd-run').allTextContents()).some((t) => t.includes('Downloaded by')), 'the old text is still open');
    await other.pause();
    const words = await wordsAt(other);
    await until(async () => (await other.page.locator('.rd-run').allTextContents()).every((t) => !t.includes('Downloaded by')), 'the new text is open');
    await isAtWords(other, words, 'it is at the word where it was paused');
    await reader.waitUntilSaved(paper, await other.spot());
  });

  browserTest('what was read without a signal is found in the new text', async (reader) => {
    const { paper, page } = await setUp(reader);
    const travelling = await reader.device({ desktop: true });
    const other = await openPaper(travelling, paper);
    await travelling.context.setOffline(true);
    await other.tapSentence(26);
    await other.wait(1800);
    await other.pause();
    const words = await wordsAt(other);
    await other.close();
    await page.reload();
    await readAgain(page);
    await travelling.context.setOffline(false);
    const again = await openPaper(travelling, paper);
    await isAtWords(again, words, 'the paper is where it was left in the tunnel');
  });

  browserTest('a paper is as it was when reading it again fails, and it can be tried again', async (reader) => {
    const { paper, device, page } = await setUp(reader);
    const screen = await openPaper(device, paper);
    const words = await listenFrom(reader, screen, 17);
    const before = JSON.stringify((await reader.api(`papers?ids=${paper}`)).papers);
    await page.reload();
    reader.services.refuses = (request, pathname) => request.method === 'PUT' && pathname.endsWith('/text');
    await offer(page).click();
    await page.getByText('The paper is as it was.').waitFor({ timeout: 60_000 });
    assert.equal(JSON.stringify((await reader.api(`papers?ids=${paper}`)).papers).replace(/"openedAt":\d+/, ''), before.replace(/"openedAt":\d+/, ''));
    await screen.reload();
    await isAtWords(screen, words, 'the old text is at the same words');

    reader.services.refuses = () => false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await isDone(page);
    assert.equal(await editionOf(reader, paper), 2);
  });

  browserTest('the answer gets lost, but the new text is there', async (reader) => {
    const { paper, device, page } = await setUp(reader);
    await device.context.route('**/text', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await page.reload();
    await readAgain(page);
    assert.equal(await editionOf(reader, paper), 2);
    assert.equal(await page.locator('h1').textContent(), TITLE);
  });

  browserTest('a file that was not kept is asked for, and another paper is not taken for it', async (reader) => {
    const { paper, page } = await setUp(reader, { isKept: false });
    await page.reload();
    await offer(page).click();
    const choose = page.getByRole('button', { name: 'Choose the file' });
    await choose.waitFor();
    const input = page.getByLabel('The file of this paper');
    await input.setInputFiles({ name: 'other.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
    await page.getByText('That file holds another paper.').waitFor({ timeout: 60_000 });
    assert.equal(await editionOf(reader, paper), 1);
    await input.setInputFiles({ name: 'honey.pdf', mimeType: 'application/pdf', buffer: pdf });
    await isDone(page);
    assert.equal(await editionOf(reader, paper), 2);
    // From now on it is there
    await until(async () => (await page.request.get(`${new URL(page.url()).origin}/api/papers/${paper}/original`)).ok(), 'the file is kept');
  });

  browserTest('only a paper with an older reading offers it', async (reader) => {
    const { page } = await setUp(reader, { more: { readBy: { from: 'pdf', version: READING_VERSION.pdf } } });
    await page.locator('h1').waitFor();
    await page.locator('.your-reading').waitFor();
    assert.equal(await offer(page).count(), 0);
  });
});
