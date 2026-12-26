// Chat, notes and answers beside the text. The page itself stays as it is and is never covered.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const WIDE = { desktop: true, context: { viewport: { width: 1440, height: 900 } } };
const DRAWING = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="440" viewBox="0 0 640 440"><path d="M80 220 320 80l240 140" fill="none" stroke="#000"/></svg>';

/** A database that has one molecule. Drawings are kept for every reader, so each test has a number of its own. `drawings.fail` holds the drawing back. */
function chemistry(ref, drawings = {}) {
  return (url) => {
    if (url.includes('/ols4/api/search')) {
      const isKnown = new URL(url).searchParams.get('q') === 'fengycin';
      return Response.json({ response: { docs: isKnown ? [{ obo_id: ref, label: 'fengycin', synonym: ['Fengycins'] }] : [] } });
    }
    if (!url.includes('/chebi/backend/')) return undefined;
    drawings.asked = (drawings.asked ?? 0) + 1;
    if (drawings.fail) return new Response('', { status: 503 });
    return new Response(DRAWING, { headers: { 'content-type': 'image/svg+xml' } });
  };
}

/** Where every line of the text stands, and what lies over it */
const textOf = (page) =>
  page.evaluate(() => {
    const view = document.querySelector('.rd-scroll').getBoundingClientRect();
    const lines = [...document.querySelectorAll('.rd-run')].flatMap((run) => [...run.getClientRects()].map((r) => ({ run, r }))).filter(({ r }) => r.width > 4 && r.top > view.top + 70 && r.bottom < view.bottom - 4);
    return {
      lines: lines.map(({ r }) => [r.left, r.top, r.width].map(Math.round).join(' ')),
      covered: lines.filter(({ r }) => [0.02, 0.5, 0.98].some((x) => !document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)?.closest('.rd-page p, .rd-page h2, .rd-page h3'))).length,
    };
  });

async function askAbout(screen, passage, question, [from, to] = [30, 70]) {
  await screen.select(passage, from, to);
  await screen.page.locator('.rd-select').getByText('Ask', { exact: true }).click();
  await screen.page.locator('.rd-chat .mc > blockquote').waitFor();
  await screen.page.fill('.rd-chat textarea', question);
  await screen.page.keyboard.press('Enter');
}

browserTests('The margin', () => {
  for (const [name, options] of Object.entries({ 'a wide screen': WIDE, 'a small laptop': { desktop: true, context: { viewport: { width: 1100, height: 700 } } } })) {
    browserTest(`has the chat beside the words it is about, and the text stays as it is, on ${name}`, async (reader) => {
      reader.services.answers = 'It **falls steadily**. '.repeat(40);
      const paper = await reader.addPaper();
      const screen = await (await reader.device(options)).open(paper);
      const { page } = screen;
      await screen.select(12, 30, 70);
      const before = await textOf(page);
      assert(before.lines.length > 8);
      const line = await page.evaluate(() => getSelection().getRangeAt(0).getClientRects()[0].top);
      await page.locator('.rd-select').getByText('Ask', { exact: true }).click();
      const chat = page.locator('.rd-chat .mc');
      await chat.waitFor();
      await screen.wait(300);
      assert.deepEqual(await textOf(page), { ...before, covered: 0 });
      const box = await chat.boundingBox();
      assert(Math.abs(box.y - line) < 60 || box.y < line, `the chat is at ${box.y}, and the words at ${line}`);

      await page.fill('.rd-chat textarea', 'Why?');
      await page.keyboard.press('Enter');
      await page.locator('.rd-chat .pb-answer').waitFor();
      await screen.wait(300);
      assert.deepEqual(await textOf(page), { ...before, covered: 0 }, 'with a long answer');
      const { y, height } = await chat.boundingBox();
      const bar = await page.locator('.transport-bar').boundingBox();
      assert(y > 60 && y + height <= bar.y, `the chat goes from ${y} to ${y + height}, and the bar begins at ${bar.y}`);

      await page.keyboard.press('Escape');
      await chat.waitFor({ state: 'detached' });
      await page.locator('.rd-asked', { hasText: 'Why?' }).waitFor();
      await screen.wait(300);
      assert.deepEqual(await textOf(page), { ...before, covered: 0 }, 'with the closed question');
    });
  }

  browserTest('keeps every question at its place, to read again and to go on with', async (reader) => {
    reader.services.answers = 'First answer.';
    const paper = await reader.addPaper();
    const device = await reader.device(WIDE);
    let screen = await device.open(paper);
    await askAbout(screen, 3, 'What is this?');
    await screen.page.locator('.rd-chat .pb-answer').waitFor();
    await screen.reload();
    const { page } = screen;
    const card = page.locator('.rd-asked');
    await card.getByRole('button', { name: 'What is this?' }).click();
    await page.locator('.rd-chat .pb-answer', { hasText: 'First answer.' }).waitFor();
    reader.services.answers = 'Second answer.';
    await page.fill('.rd-chat textarea', 'And why?');
    await page.keyboard.press('Enter');
    await page.locator('.rd-chat .pb-answer', { hasText: 'Second answer.' }).waitFor();
    // It is still about the same words
    const { exchanges } = await reader.notebook(paper);
    assert.equal(exchanges.length, 2);
    assert.equal(new Set(exchanges.map((e) => `${e.segmentIndex} ${e.question.split('\n')[0]}`)).size, 1);
    await page.keyboard.press('Escape');
    assert.equal(await card.count(), 1);
    await card.getByText('2 questions here').waitFor();
  });

  browserTest('shows a structure from the database, never one from the AI', async (reader) => {
    const drawings = {};
    reader.services.outside = chemistry('CHEBI:29583', drawings);
    reader.services.answers = `Here it is.\n\n[[structure: fengycin]]\n\n![made up](structure:CHEBI:1)`;
    const paper = await reader.addPaper();
    const screen = await (await reader.device(WIDE)).open(paper);
    const { page } = screen;
    await askAbout(screen, 3, 'Show the structure in the margin');
    const picture = page.locator('.rd-chat .answer-picture');
    await until(() => picture.locator('img').evaluateAll((all) => all.length === 1 && all[0].naturalWidth > 0), 'the structure is drawn');
    assert.equal(await picture.getByRole('link').getAttribute('href'), 'https://www.ebi.ac.uk/chebi/CHEBI:29583');
    assert.equal(drawings.asked, 1, 'the drawing was fetched more than once');
    // It stays beside the words when the chat is closed
    await page.keyboard.press('Escape');
    await page.locator('.rd-asked .answer-picture img').waitFor();
    // A tap draws it large
    await page.locator('.rd-asked .answer-image').click();
    await page.locator('dialog[open] img, .rd-zoom img').first().waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.rd-chat .mc').count(), 0, 'a tap on the picture opened the chat');

    // The model is told what it asked for, not what became of it
    await page.locator('.rd-asked-open').click();
    await page.fill('.rd-chat textarea', 'And its mass?');
    await page.keyboard.press('Enter');
    await until(() => reader.services.asked.length === 2, 'the next question is asked');
    assert.match(JSON.stringify(reader.services.asked[1]), /\[\[structure: fengycin\]\]/);
  });

  browserTest('says when no database has a structure, and fetches a drawing again when it failed', async (reader) => {
    const drawings = { fail: true };
    reader.services.outside = chemistry('CHEBI:29584', drawings);
    reader.services.answers = '[[structure: unobtainium | wishalloy]]';
    const screen = await (await reader.device(WIDE)).open(await reader.addPaper());
    const { page } = screen;
    await askAbout(screen, 3, 'Draw it');
    await page.locator('.rd-chat .pb-answer', { hasText: 'no structure under the name unobtainium or wishalloy' }).waitFor();
    assert.equal(await page.locator('.answer-picture').count(), 0);

    reader.services.answers = '[[structure: fengycin]]';
    await page.fill('.rd-chat textarea', 'Then fengycin');
    await page.keyboard.press('Enter');
    await page.locator('.rd-chat').getByText('The drawing did not arrive.').waitFor();
    drawings.fail = false;
    await page.locator('.rd-chat .answer-picture').getByRole('button', { name: 'Try again' }).click();
    await until(() => page.locator('.rd-chat .answer-picture img').evaluate((img) => img.naturalWidth > 0), 'the structure is drawn');
    assert.equal(await page.locator('.rd-note-writing').count(), 0, 'the press began a note');
  });

  browserTest('shows a figure of the paper by its label', async (reader) => {
    const paper = await reader.addPaper((id) => {
      const made = longPaper(id);
      const figure = { type: 'figure', figureLabel: 'Figure 2', figureCaption: 'A drop.', assetKey: 'fig-2', displayText: 'A drop.' };
      return { ...made, segments: made.segments.map((s, i) => (i === 5 ? { ...s, ...figure } : s)) };
    });
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const device = await reader.device(WIDE);
    await (await device.visit('library')).evaluate(async ([url, picture]) => fetch(url, { method: 'PUT', body: await (await fetch(picture)).blob() }), [`/api/papers/${paper}/assets/fig-2`, png]);
    reader.services.answers = 'See below.\n[[figure: Fig. 2A]]';
    const screen = await device.open(paper);
    await askAbout(screen, 3, 'Show it');
    const picture = screen.page.locator('.rd-chat .answer-picture');
    await picture.getByText('Figure 2 of this paper').waitFor();
    await until(() => picture.locator('img').evaluate((img) => img.naturalWidth > 0), 'the figure is shown');
  });

  browserTest('is for one thing at a time, and scrolling the chat leaves the page with the voice', async (reader) => {
    reader.services.answers = 'A long answer. '.repeat(200);
    const screen = await (await reader.device(WIDE)).open(await reader.addPaper());
    const { page } = screen;
    await askAbout(screen, 1, 'Why?', [0, 20]);
    await page.locator('.rd-chat .pb-answer').waitFor();
    await screen.play();
    const list = await page.locator('.rd-chat .pb-messages').boundingBox();
    await page.mouse.move(list.x + 60, list.y + 60);
    const top = () => page.locator('.rd-scroll').evaluate((el) => el.scrollTop);
    const at = await top();
    await page.mouse.wheel(0, 120);
    await until(() => page.locator('.rd-chat .pb-messages').evaluate((el) => el.scrollTop > 60), 'the chat scrolls');
    assert.equal(await top(), at, 'the page moved with it');
    assert.equal(await screen.backToVoice.count(), 0, 'the page left the voice');
    await screen.pause();

    // A click on an empty line of the margin starts a note, and the chat makes way
    const margin = await page.locator('.rd-margin').boundingBox();
    const chat = await page.locator('.rd-chat .mc').boundingBox();
    await page.mouse.click(margin.x + 60, chat.y + chat.height + 30);
    await page.locator('.rd-note-writing textarea').waitFor();
    assert.equal(await page.locator('.rd-chat .mc').count(), 0);
  });

  browserTest('goes with the page: under the paragraph in a narrow window, and in the play bar in the Watch view', async (reader) => {
    reader.services.answers = 'An answer.';
    const screen = await (await reader.device(WIDE)).open(await reader.addPaper());
    const { page } = screen;
    await askAbout(screen, 3, 'Why?');
    await page.locator('.rd-chat .pb-answer').waitFor();
    await page.setViewportSize({ width: 700, height: 900 });
    await page.locator('.rd-chat.is-under .pb-answer').waitFor();
    assert.equal(await page.locator('.transport-bar[data-chat]').count(), 0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.rd-chat-rail .pb-answer').waitFor();
    await screen.show('Watch');
    assert.equal(await page.locator('.transport-bar[data-chat]').count(), 0, 'the chat covers the video');
    await page.click('.pb-chat-button');
    await page.locator('.transport-bar[data-chat] .pb-answer').waitFor();
    // Open in the play bar, it goes on by the passage that the page then shows
    await screen.show('Read');
    await page.locator('.rd-chat .mc').waitFor();
    assert.equal(await page.locator('.transport-bar[data-chat]').count(), 0);
  });

  for (const [name, options] of Object.entries({ 'a phone': {}, 'a phone held sideways': { context: { viewport: { width: 844, height: 390 } } } })) {
    browserTest(`makes room under the paragraph where there is none beside it, on ${name}`, async (reader) => {
      reader.services.answers = 'It **falls steadily**. '.repeat(60);
      const paper = await reader.addPaper();
      const screen = await (await reader.device(options)).open(paper);
      const { page } = screen;
      /** The chat or the card, in relation to the paragraph it is about and to what follows */
      const layout = (selector) =>
        page.evaluate((selector) => {
          const card = document.querySelector(selector).getBoundingClientRect();
          const about = document.querySelector('.rd-run[data-segment="12"]').closest('p');
          const lines = [...document.querySelectorAll('.rd-page > p, .rd-page > h2')].flatMap((p) => [...p.getClientRects()]);
          return {
            under: Math.round(card.top - about.getBoundingClientRect().bottom),
            over: lines.filter((r) => r.height && r.left < card.right && r.right > card.left && r.top < card.bottom - 1 && r.bottom > card.top + 1).length,
          };
        }, selector);
      await screen.select(12, 30, 70);
      await page.locator('.rd-select').getByText('Ask', { exact: true }).click();
      await page.waitForFunction(() => document.activeElement?.matches('.rd-chat textarea'));
      await screen.wait(200);
      const open = await layout('.mc');
      assert(open.under >= 0 && open.under < 40 && open.over === 0, JSON.stringify(open));
      await page.fill('.rd-chat textarea', 'Why?');
      await page.click('.rd-chat .pb-send');
      await page.locator('.rd-chat .pb-answer').waitFor();
      await screen.wait(300);
      const answered = await layout('.mc');
      assert.equal(answered.over, 0, 'the answer lies over the text');
      const question = await page.locator('.rd-chat .pb-question').boundingBox();
      assert(question.y > 56 && question.y < page.viewportSize().height / 2, `the question is at ${question.y}`);

      await page.getByRole('button', { name: 'Close chat' }).click();
      await screen.reload();
      const card = page.locator('.rd-asked', { hasText: 'Why?' });
      await card.getByText('falls steadily').first().waitFor();
      assert.equal((await layout('.rd-asked')).over, 0);
      await card.getByRole('button', { name: 'Why?' }).click();
      await page.locator('.rd-chat .pb-answer').waitFor();
    });
  }

  browserTest('keeps the page still while the chat is open in the text, and then brings the voice back', async (reader) => {
    reader.services.answers = 'Short.';
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    await screen.tapSentence(3);
    await screen.wait(600);
    await page.click('.pb-chat-button');
    await page.fill('.rd-chat textarea', 'Why?');
    await page.click('.rd-chat .pb-send');
    await page.locator('.rd-chat .pb-answer').waitFor();
    await screen.wait(300);
    const top = () => page.locator('.rd-scroll').evaluate((el) => el.scrollTop);
    const at = await top();
    const said = await screen.wordsSaid();
    await until(async () => (await screen.wordsSaid()) > said + 25, 'the voice reads on');
    assert.equal(await top(), at, 'the page moved away from the chat');
    // A finger that moves the page a little doesn't send it after the voice either
    await page.locator('.rd-scroll').dispatchEvent('touchmove');
    await page.locator('.rd-scroll').evaluate((el) => el.scrollBy(0, 20));
    await screen.wait(1800);
    assert(Math.abs((await top()) - at - 20) < 3, 'the page moved away from the chat');
    await page.getByRole('button', { name: 'Close chat' }).click();
    if (await screen.backToVoice.count()) await screen.backToVoice.click();
    await screen.assertVisible('the voice is out of sight after the chat');
  });

  for (const played of [false, true]) {
    browserTest(`gives a long chat's room back when it is closed, and the paragraph stands where it stood, ${played ? 'after listening elsewhere' : 'in a paper never played'}`, async (reader) => {
      reader.services.answers = Array.from({ length: 12 }, (_, i) => `Reason ${i + 1} is that the model learns from longer trajectories, which are more stable over long times.`).join('\n\n');
      const paper = await reader.addPaper();
      const device = await reader.device();
      const screen = await device.open(paper);
      const { page } = screen;
      if (played) await screen.listenFrom(3);
      const scroller = page.locator('.rd-scroll');
      await scroller.dispatchEvent('touchmove');
      const topOf = (segment) => page.locator(`.rd-run[data-segment="${segment}"]`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
      await scroller.evaluate((el) => el.scrollBy(0, el.querySelector('.rd-run[data-segment="30"]').getBoundingClientRect().top - 150));
      await screen.wait(400);
      const before = await topOf(30);
      await page.click('.pb-chat-button');
      for (const question of ['Why?', 'And then?']) {
        await page.fill('.rd-chat textarea', question);
        await page.click('.rd-chat .pb-send');
        await page.locator('.rd-chat .exchange', { hasText: question }).getByText('Reason 12').waitFor();
      }
      await scroller.dispatchEvent('touchmove');
      await scroller.evaluate((el) => el.scrollBy(0, -60));
      await screen.wait(400);
      assert((await topOf(30)) < -300, 'the chat is not long enough to hide its paragraph');
      const { block } = await until(() => reader.savedSpot(paper).spot?.page, 'the place is saved');
      const own = await page.locator('.rd-run[data-segment="30"]').evaluate((el) => el.closest('[data-block]').dataset.block);
      assert.equal(block, own);
      const { offset } = reader.savedSpot(paper).spot.page;
      assert(offset < 1, `a place below the paragraph is saved: ${offset}`);

      await page.click('.pb-chat-button');
      await screen.wait(600);
      const after = await topOf(30);
      assert(Math.abs(after - before) < 4, `the paragraph went from ${before} to ${after}`);
    });
  }
});
