// The chat about a paper: what a question is about, what can be done with an answer, and what happens when none comes.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const SIDEWAYS = { context: { viewport: { width: 750, height: 340 } } };
const ANSWER = 'It **falls steadily** as $n$ grows.';

/** The open chat: beside or under the text in the Read view, in the play bar in the Watch view */
const IN_VIEW = '.rd-chat .mc, .transport-bar[data-chat]';

const lastAsked = (reader) => reader.services.asked.at(-1);
const askedOf = (reader) => String(lastAsked(reader).at(-1).content ?? '');

const chatOf = async (reader, paper) => (await reader.api(`papers/${paper}/notebook`)).exchanges;

async function openChat(screen) {
  await screen.page.click('.pb-chat-button');
  await screen.page.waitForSelector(IN_VIEW);
  await screen.wait(500);
}

async function ask(screen, question) {
  await screen.page.fill('.pb-compose textarea', question);
  await screen.page.click('.pb-send');
}

/** Whether all of something can be seen in the list of answers, and isn't cut off by it */
const isInView = (page, selector) =>
  page.evaluate((selector) => {
    const box = document.querySelector('.pb-messages').getBoundingClientRect();
    const [at] = [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect()).slice(-1);
    return Boolean(at) && at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
  }, selector);

browserTests('The chat', () => {
  for (const desktop of [false, true]) {
    browserTest(`is about what is before the reader's eyes, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      reader.services.answers = ANSWER;
      const paper = await reader.addPaper();
      const screen = await (await reader.device({ desktop })).open(paper);
      const { page } = screen;
      const placeholder = () => page.locator('.pb-compose textarea').getAttribute('placeholder');
      const heading = page.locator('.rd-page').getByText('6 Part 6', { exact: true });
      await heading.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.move(200, 300);
      if (desktop) await page.mouse.wheel(0, 40);
      else await page.locator('.rd-scroll').dispatchEvent('touchmove');
      await page.locator('.rd-scroll').evaluate((el) => el.scrollBy(0, 5));
      await screen.wait(400);
      await openChat(screen);
      assert.equal(await placeholder(), 'Ask about Part 6');
      await ask(screen, 'Why?');
      const [saved] = await until(async () => {
        const all = await chatOf(reader, paper);
        return all.length && all;
      }, 'the answer is saved');
      assert.equal(saved.placeLabel, 'Part 6');
      assert.match(String(lastAsked(reader)[0].content), /"chapterTitle": "Part 6"/);

      // It stays with its passage, and opens anew at the voice
      await page.getByRole('button', { name: 'Close chat' }).click();
      // Back at the voice it goes by the voice again
      await page.locator('.rd-scroll').evaluate((el) => el.scrollTo(0, 0));
      await openChat(screen);
      await until(async () => (await placeholder()) === 'Ask about Part 1', 'the chat is about the voice');
    });

    browserTest(`asks about selected words, and keeps the answer, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      reader.services.answers = ANSWER;
      const paper = await reader.addPaper();
      const device = await reader.device({ desktop });
      await device.context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const screen = await device.open(paper);
      const { page } = screen;
      await screen.select(3, 30, 70);
      const bar = await page.locator('.rd-select').boundingBox();
      assert(bar.x >= 0 && bar.x + bar.width <= page.viewportSize().width, 'the buttons are wider than the screen');
      await page.locator('.rd-select').getByText('Ask', { exact: true }).click();
      const about = page.locator('.rd-chat .mc > blockquote');
      await about.waitFor();
      const words = (await about.textContent()).trim();
      assert(words.length > 20);
      await page.waitForFunction(() => document.activeElement?.matches('.pb-compose textarea'));
      await ask(screen, 'What does this mean?');
      await page.locator('.pb-answer').waitFor();
      assert.equal(askedOf(reader), `“${words}”\n\nWhat does this mean?`);

      await page.getByRole('button', { name: 'Copy' }).click();
      await page.getByRole('button', { name: 'Copied' }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ANSWER);

      // The answer itself stays by the words
      await page.getByRole('button', { name: 'Close chat' }).click();
      await page.locator('.rd-asked', { hasText: 'What does this mean?' }).getByText('falls steadily').waitFor();

      // The Video view has no place for that, but an answer can be kept as a note there. On a phone its buttons fade.
      if (!desktop) return;
      await screen.show('Watch');
      await page.click('.pb-chat-button');
      assert.equal((await page.locator('.pb-question blockquote').textContent()).trim(), words);
      await page.getByRole('button', { name: 'Keep as a note' }).click();
      await page.getByRole('button', { name: 'Kept as a note' }).waitFor();
      const [note] = await until(async () => {
        const { notes } = await reader.api(`papers/${paper}/notebook`);
        return notes.length && notes;
      }, 'the note is saved');
      assert.deepEqual([note.note, note.by, note.quote, note.place.from[0]], [ANSWER, 'ai', words, 3]);
    });
  }

  for (const [name, options] of Object.entries({ 'a phone': {}, 'a phone held sideways': SIDEWAYS, 'a computer': { desktop: true } })) {
    browserTest(`shows at once why no answer came, on ${name}`, async (reader) => {
      reader.services.answers = 'A long answer. '.repeat(60);
      const screen = await (await reader.device(options)).open(await reader.addPaper());
      const { page } = screen;
      await openChat(screen);
      await ask(screen, 'One?');
      await page.locator('.pb-answer').waitFor();
      reader.services.aiRefuses = 402;
      await ask(screen, 'Two?');
      await page.waitForSelector('.pb-problem');
      await until(() => isInView(page, '.pb-problem .text-btn'), 'the button to try again is in view');

      // Without a signal it doesn't ask to sign in
      await page.locator('.pb-problem').getByText('Try again').waitFor();
      await screen.device.context.setOffline(true);
      await ask(screen, 'Three?');
      await page.locator('.pb-problem', { hasText: 'No connection. Try again when you are back online.' }).waitFor();
      await screen.device.context.setOffline(false);
      reader.services.aiRefuses = 0;
      reader.services.answers = 'Here it is.';
      await page.locator('.pb-problem', { hasText: 'No connection' }).getByText('Try again').click();
      await page.locator('.pb-answer', { hasText: 'Here it is.' }).waitFor();
    });
  }

  browserTest('makes way for the contents on a phone, and they for the chat', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    const { page } = screen;
    const contents = page.locator('.companion-panel');
    await page.getByRole('button', { name: /contents/i }).first().click();
    await contents.waitFor();
    await openChat(screen);
    assert.equal(await contents.count(), 0);
    await page.getByRole('button', { name: /contents/i }).first().click();
    await contents.waitFor();
    assert.equal(await page.locator(IN_VIEW).count(), 0);
  });

  browserTest('opens what an answer of a call rests on', async (reader) => {
    const [paper, other] = [await reader.addPaper(), await reader.addPaper()];
    const at = Date.now();
    const source = { key: 'S1', kind: 'passage', paperId: other, title: 'Another paper', label: 'Part 6', at: '30' };
    const turns = [{ id: 'q', role: 'user', text: 'Is this so?', at }, { id: 'a', role: 'assistant', text: 'It is.', at, sources: [source] }];
    await reader.api(`papers/${paper}/calls/c`, { method: 'PUT', body: { id: 'c', paperId: paper, startedAt: at, endedAt: at, updatedAt: at, summary: '', turns, findings: [] } });
    const { page } = await (await reader.device({ desktop: true })).open(paper);
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    await page.click('.pb-chat-button');
    await page.locator('.pb-answer .cite').first().click();
    await until(() => page.url().includes(other), 'the other paper opens');
  });

  browserTest('still has a question that failed after the paper was left', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    const { page } = screen;
    let fail;
    reader.services.refuses = (_, pathname) => pathname === '/api/ask' && new Promise((resolve) => (fail = () => resolve(true)));
    await openChat(screen);
    await ask(screen, 'Is it still there?');
    await until(() => fail, 'the question is sent');
    const paperUrl = page.url();
    await page.evaluate(() => (location.hash = '#/'));
    await until(async () => !(await page.locator('.rd-page').count()), 'the paper is left');
    fail();
    await screen.wait(500);
    await page.evaluate((url) => (location.hash = new URL(url).hash), paperUrl);
    await page.locator('.pb-chat-button .pb-news').waitFor();
    await page.click('.pb-chat-button');
    await page.locator('.pb-question', { hasText: 'Is it still there?' }).waitFor();
    await page.locator('.pb-problem').getByText('Try again').waitFor();
  });

  browserTest('opens with Space when the keyboard is on its button, and the voice stays as it is', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    const { page } = screen;
    await page.keyboard.press('Tab');
    await page.locator('.pb-chat-button').focus();
    await page.keyboard.press('Space');
    await page.waitForSelector(IN_VIEW);
    assert(!(await screen.isPlaying()));

    // Held down elsewhere, it plays once
    await page.evaluate(() => document.activeElement.blur());
    for (let i = 0; i < 4; i += 1) await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    assert(await screen.isPlaying());
  });
});
