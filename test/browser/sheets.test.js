// Read on the pages of the paper's own PDF. Everything that the text can do has to work there too.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makeJournalPdf, makeTextPdf, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const DESKTOP = { desktop: true, context: { viewport: { width: 1440, height: 900 } } };
/** A passage in the middle of the paper, and one further on */
const PASSAGE = 21;
const LATER = 39;

/** What is on the screen of the spoken word, and how the page lies there */
const look = (screen) =>
  screen.page.evaluate(() => {
    const box = document.querySelector('.rd-scroll');
    const view = box.getBoundingClientRect();
    const word = document.querySelector('.is-word .pl-b')?.getBoundingClientRect();
    return {
      isInside: Boolean(word) && word.left >= view.left && word.right <= view.right + 1 && word.top >= view.top + 50 && word.bottom <= innerHeight,
      pageWidth: document.querySelector('.pl-stack').getBoundingClientRect().width,
      top: box.scrollTop,
      left: box.scrollLeft,
    };
  });

/** Ends once a page is drawn. That takes a processor that other tests are busy with too, so it may take long here. */
const drawn = (screen) => screen.page.waitForSelector('.pl-ink canvas', { timeout: 60_000 });

async function turnOn(screen) {
  const button = screen.page.getByRole('button', { name: 'PDF layout' });
  if (await button.count()) await button.click();
  else {
    await screen.page.getByRole('button', { name: 'More' }).click();
    await screen.page.getByRole('switch', { name: 'PDF layout' }).click();
    await screen.page.keyboard.press('Escape');
  }
  await drawn(screen);
  await screen.wait(400);
}

async function addJournalPaper(reader, more) {
  const id = await reader.addPaper(longPaper, more);
  await reader.addOriginal(id, await makeJournalPdf(longPaper(id, more)));
  return id;
}

browserTests('The PDF layout', () => {
  for (const [where, options] of [['a phone', {}], ['a computer', DESKTOP]]) {
    browserTest(`follows the voice, keeps the spot and is there again after a reload, on ${where}`, async (reader) => {
      const device = await reader.device(options);
      const screen = await device.open(await addJournalPaper(reader));
      const before = await screen.listenFrom(PASSAGE);
      await turnOn(screen);
      await screen.assertSpot(before, 'The pages lost the spot of the text');
      assert((await look(screen)).isInside, 'The spoken word is not on the screen');

      for (const passage of [PASSAGE + 1, LATER, PASSAGE]) {
        const spot = await screen.listenFrom(passage);
        assert(spot.passage >= passage && spot.passage <= passage + 1, `${passage} was tapped and ${spot.passage} is read`);
        await screen.wait(400);
        assert((await look(screen)).isInside, `The word of passage ${passage} is not on the screen`);
      }
      const spot = await screen.spot();
      await screen.reload();
      await drawn(screen);
      await screen.wait(400);
      await screen.assertSpot(spot, 'The spot is another one after the reload');
      assert((await look(screen)).isInside, 'The word is not on the screen after the reload');
      // And back to the text
      if (options.desktop) await screen.page.getByRole('button', { name: 'PDF layout' }).click();
      else {
        await screen.page.getByRole('button', { name: 'More' }).click();
        await screen.page.getByRole('switch', { name: 'PDF layout' }).click();
      }
      await screen.page.waitForSelector('.rd-p');
      await screen.wait(400);
      await screen.assertSpot(spot, 'The text lost the spot of the pages');
      await screen.assertVisible('The word is not in sight in the text');
    });

    browserTest(`stays where the reader scrolled to, on ${where}`, async (reader) => {
      const device = await reader.device(options);
      const screen = await device.open(await addJournalPaper(reader));
      await turnOn(screen);
      await screen.listenFrom(PASSAGE);
      const box = await screen.page.locator('.rd-scroll').boundingBox();
      await screen.page.mouse.move(box.x + 100, box.y + 300);
      await screen.page.mouse.wheel(0, 1700);
      await screen.wait(700);
      const there = await look(screen);
      await screen.reload();
      await drawn(screen);
      await screen.wait(400);
      const back = await look(screen);
      assert(Math.abs(back.top - there.top) <= 2 && Math.abs(back.left - there.left) <= 2, `It was at ${there.left}, ${there.top} and is at ${back.left}, ${back.top}`);
      assert(await screen.page.getByRole('button', { name: /to the voice/ }).isVisible(), 'There is no way back to the voice');
    });
  }

  browserTest('fills a phone with the column that is read, and shows all of a wide title', async (reader) => {
    const device = await reader.device();
    const screen = await device.open(await addJournalPaper(reader));
    await turnOn(screen);
    const width = screen.page.viewportSize().width;
    const first = await look(screen);
    assert(first.pageWidth < width * 1.35, `The first page is ${first.pageWidth} wide on a screen of ${width}`);
    await screen.listenFrom(PASSAGE);
    await screen.wait(400);
    const column = await screen.page.evaluate((passage) => {
      const boxes = [...document.querySelectorAll(`[data-segment="${passage}"] .pl-b`)].map((b) => b.getBoundingClientRect());
      return Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left));
    }, LATER);
    assert(column > width * 0.85 && column <= width, `The column is ${column} wide on a screen of ${width}`);
  });

  browserTest('takes notes beside their line on a computer and under the page on a phone', async (reader) => {
    const id = await addJournalPaper(reader);
    for (const options of [DESKTOP, {}]) {
      const device = await reader.device(options);
      const screen = await device.open(id);
      await turnOn(screen);
      const passage = options.desktop ? 3 : 12;
      await screen.select(passage, 0, 40);
      await screen.page.getByRole('button', { name: 'Comment' }).click();
      const words = `A note on ${passage}`;
      await screen.page.keyboard.type(words);
      if (!options.desktop) assert(await screen.page.locator('.pl-hand textarea').isVisible(), 'The note that is written is not over the page');
      await screen.page.getByRole('button', { name: 'Done' }).click();
      const { notes } = await until(async () => {
        const book = await reader.notebook(id);
        return book.notes.some((n) => n.note === words) && book;
      }, 'the library has the note');
      const note = notes.find((n) => n.note === words);
      assert.equal(note.place.from[0], passage);
      assert(longPaper('').segments[passage].displayText.startsWith(note.quote), `The note is about "${note.quote}"`);
      await screen.wait(500);
      const at = await screen.page.evaluate(([id, words]) => {
        const card = [...document.querySelectorAll('.rd-note')].find((n) => n.textContent.includes(words)).getBoundingClientRect();
        const mark = document.querySelector(`[data-note="${id}"] .pl-b`).getBoundingClientRect();
        const sheets = [...document.querySelectorAll('.pl-sheet')].map((s) => s.getBoundingClientRect());
        const own = sheets.findIndex((s) => mark.top >= s.top && mark.bottom <= s.bottom);
        return { card, mark, sheet: sheets[own], next: sheets[own + 1] };
      }, [note.id, words]);
      if (options.desktop) {
        assert(at.card.left >= at.sheet.right, 'The note lies over the page');
        assert(Math.abs(at.card.top - at.mark.top) < 30, `The note is ${at.card.top - at.mark.top} from its line`);
      } else assert(at.card.top >= at.sheet.bottom - 1 && at.card.bottom <= at.next.top, 'The note is not between its page and the next one');
    }
  });

  browserTest('shows a source that is tapped, and copies words in one piece', async (reader) => {
    const more = {
      segments: longPaper('').segments.map((s, i) => (i === 2 ? { ...s, displayText: `The drops settle slowly [2] and then stay where they are for good. ${s.displayText}` } : s)),
    };
    const id = await addJournalPaper(reader, more);
    const device = await reader.device(DESKTOP);
    const screen = await device.open(id);
    await turnOn(screen);
    const cite = screen.page.locator('[data-segment="2"] .rd-cite').first();
    await cite.click();
    const card = screen.page.locator('.rf-card');
    await card.waitFor();
    assert.match(await card.innerText(), /A\. Author/);
    assert(!(await screen.isPlaying()), 'The tap on the source started the voice');
    await screen.page.keyboard.press('Escape');
    const copied = await screen.page.evaluate(() => {
      const [first, , third] = document.querySelectorAll('[data-segment="2"] .pl-b');
      const range = document.createRange();
      range.setStart(first.firstChild, 0);
      range.setEndAfter(third);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const data = new DataTransfer();
      third.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData('text/plain');
    });
    assert.match(copied, /^The drops settle slowly \[2\] and then stay[^\n]*$/);
  });

  browserTest('asks for a PDF that it doesn’t have, and not for that of another paper', async (reader) => {
    const id = await reader.addPaper();
    const device = await reader.device(DESKTOP);
    const screen = await device.open(id);
    await screen.page.getByRole('button', { name: 'PDF layout' }).click();
    const field = screen.page.locator('.pl-wait input[type=file]');
    await field.waitFor({ state: 'attached' });
    const other = await makeTextPdf('On honey', ['Honey flows out of its jar very slowly when the kitchen is cold.', 'Nobody has measured this with a clock before, so we did.']);
    await field.setInputFiles({ name: 'other.pdf', mimeType: 'application/pdf', buffer: other });
    await screen.page.getByText('This PDF is another paper').waitFor();
    await field.setInputFiles({ name: 'right.pdf', mimeType: 'application/pdf', buffer: await makeJournalPdf(longPaper(id)) });
    await drawn(screen);
    // It is kept in the library, for the reader's other devices
    const phone = await reader.device();
    await until(async () => (await phone.context.request.get(new URL(`/api/papers/${id}/original`, screen.page.url()).href)).ok(), 'the library has the file');
    const onPhone = await phone.open(id);
    await turnOn(onPhone);
  });

  browserTest('isn’t offered for a Word document', async (reader) => {
    const device = await reader.device();
    const screen = await device.open(await reader.addPaper(longPaper, { sourceRef: 'notes.docx' }));
    await screen.page.getByRole('button', { name: 'More' }).click();
    assert(await screen.page.getByRole('switch', { name: /PDF layout/ }).isDisabled());
  });
});
