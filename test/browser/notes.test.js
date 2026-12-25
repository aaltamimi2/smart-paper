// Notes in the margin, written and spoken: none is lost, and none moves the reading spot.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const SPOKEN = 'This is the same trick as last year, check the friction.';

const notesOn = async (reader, paper) => (await reader.api(`papers/${paper}/notebook`)).notes;
const waitForNotes = (reader, paper, count) =>
  until(async () => {
    const notes = await notesOn(reader, paper);
    return notes.length === count && notes;
  }, `${count} notes are saved`);

browserTests('Notes', () => {
  for (const desktop of [false, true]) {
    browserTest(`spoken about selected text on a ${desktop ? 'computer' : 'phone'}, while the paper waits`, async (reader) => {
      reader.services.hears = SPOKEN;
      const paper = await reader.addPaper();
      const screen = await (await reader.device({ desktop })).open(paper);
      await screen.tapSentence(2);
      await screen.wait(2500);
      await screen.select(3, 10, 60);
      await screen.button('Speak a note').click();
      await screen.talk();
      await until(async () => !(await screen.isPlaying()), 'the paper waits');
      const spot = await screen.spot();
      assert.equal(await screen.page.locator('.rd-note.is-listening').count(), 1);
      await until(() => screen.isPlaying(), 'the paper goes on by itself');
      const after = await screen.spot();
      assert(after.passage === spot.passage ? after.word >= spot.word && after.word - spot.word < 5 : after.passage === spot.passage + 1);
      const [note] = await waitForNotes(reader, paper, 1);
      assert.equal(note.via, 'voice');
      assert.equal(note.note, SPOKEN);
      assert.equal(note.place.from[0], 3);
      await screen.page.locator('.rd-note', { hasText: SPOKEN }).waitFor();
    });

    browserTest(`spoken from the play bar on a ${desktop ? 'computer' : 'phone'}, at the sentence being read`, async (reader) => {
      reader.services.hears = SPOKEN;
      const paper = await reader.addPaper();
      const screen = await (await reader.device({ desktop })).open(paper);
      await screen.tapSentence(6);
      await until(async () => (await screen.spot()).word >= 5, 'it reads');
      const pressed = await screen.spot();
      await screen.button('Voice note here').click();
      await screen.talk();
      await until(async () => !(await screen.isPlaying()), 'the paper waits');
      const spot = await screen.spot();
      const [note] = await waitForNotes(reader, paper, 1);
      const { from, to } = note.place;
      // The voice reads on until someone talks, which can be in the next sentence by then
      const isBefore = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);
      const isThere = isBefore(from, [spot.passage, spot.word]) && isBefore([pressed.passage, pressed.word], to);
      assert(isThere, JSON.stringify({ note, pressed, spot }));
      await until(() => screen.isPlaying(), 'the paper goes on by itself');
    });
  }

  browserTest('spoken ones wait on the device until they can be written down', async (reader) => {
    reader.services.hears = null;
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    await screen.select(3, 10, 60);
    await screen.button('Speak a note').click();
    await screen.talk();
    await screen.wait(1800);
    assert.equal(await screen.button('Done').count(), 1, 'one button ends it');
    await screen.button('Done').click();
    await page.waitForSelector('.rd-note.is-unsaved');
    assert.equal((await notesOn(reader, paper)).length, 0);
    await screen.reload();
    await page.waitForSelector('.rd-note.is-unsaved');
    reader.services.hears = SPOKEN;
    await screen.button('Try again').click();
    const [note] = await waitForNotes(reader, paper, 1);
    assert.equal(note.note, SPOKEN);
    await page.waitForSelector('.rd-note.is-saved');
  });

  browserTest('without leave to use the microphone', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    await screen.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('', 'NotAllowedError');
      };
    });
    await screen.select(3, 10, 60);
    await screen.button('Speak a note').click();
    assert.match(await screen.page.locator('.rd-notice').innerText(), /microphone/);
    assert.equal(await screen.page.locator('.rd-note').count(), 0);
  });

  browserTest('typed ones survive a server that is down and a page closed too soon', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device({ desktop: true });
    let screen = await device.open(paper);
    reader.services.refuses = (req, pathname) => req.method === 'PUT' && pathname.includes('/notes/');
    await screen.select(3, 10, 60);
    await screen.button('Comment').click();
    await screen.page.keyboard.type('keep me');
    await screen.page.keyboard.press('Enter');
    await screen.page.waitForSelector('.rd-note.is-unsaved');
    reader.services.refuses = () => false;
    await screen.reload();
    await until(async () => (await notesOn(reader, paper))[0]?.note === 'keep me', 'saved on the next visit');

    await screen.page.locator('.rd-note-words').click();
    await screen.page.keyboard.type(' too');
    await screen.wait(600);
    await screen.close();
    screen = await device.open(paper);
    await until(async () => (await notesOn(reader, paper))[0]?.note === 'keep me too', 'saved after closing while typing');
  });

  browserTest('is not said to be kept on a device that keeps nothing', async (reader) => {
    const paper = await reader.addPaper();
    const device = await reader.device({ desktop: true });
    await device.context.addInitScript(() => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('', 'InvalidStateError');
      };
    });
    const screen = await device.open(paper);
    reader.services.refuses = (req, pathname) => req.method === 'PUT' && pathname.includes('/notes/');
    await screen.select(3, 10, 60);
    await screen.button('Comment').click();
    await screen.page.keyboard.type('keep me');
    await screen.page.keyboard.press('Enter');
    await screen.page.locator('.rd-note.is-unsaved', { hasText: 'Keep this page open' }).waitFor();
  });

  browserTest('while one is written the page stays and the voice reads on', async (reader) => {
    const screen = await (await reader.device({ desktop: true })).open(await reader.addPaper());
    const { page } = screen;
    const scrolled = () => page.evaluate(() => document.querySelector('.rd-scroll').scrollTop);
    await screen.tapSentence(10);
    await screen.wait(1200);
    await screen.select(10, 10, 40);
    await screen.button('Comment').click();
    await screen.wait(300);
    const top = await scrolled();
    const { passage } = await screen.spot();
    assert(await screen.isPlaying());
    while ((await screen.spot()).passage === passage) {
      await page.keyboard.type('word ');
      await screen.wait(700);
    }
    assert(Math.abs((await scrolled()) - top) < 3, 'the page moved under the note');
    await page.keyboard.press('Enter');
    await screen.wait(1200);
    await screen.assertVisible('the page did not go back to the voice');
    assert.equal(await screen.backToVoice.count(), 0);
  });

  browserTest('a click beside one saves it, and moves nothing', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    await screen.tapSentence(2);
    await screen.wait(900);
    await screen.pause();
    const spot = await screen.spot();
    await screen.select(3, 10, 40);
    await screen.button('Comment').click();
    await page.keyboard.type('some words');
    const beside = await page.locator('.rd-run[data-segment="4"]').boundingBox();
    await page.mouse.click(beside.x + 60, beside.y + 10);
    await waitForNotes(reader, paper, 1);
    await screen.assertSpot(spot);
    assert(!(await screen.isPlaying()));

    await page.locator('.rd-note-words').click();
    await screen.button('Delete this note').click();
    await waitForNotes(reader, paper, 0);
  });

  browserTest('written in the empty margin, beside the line that was clicked', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true, context: { viewport: { width: 1440, height: 900 } } })).open(paper);
    const { page } = screen;
    const margin = await page.locator('.rd-margin').boundingBox();
    // A passage of text, and an equation
    for (const passage of [2, 5]) {
      const y = await page.evaluate((passage) => {
        const line = [...document.querySelectorAll(`[data-segment="${passage}"]`)].at(-1);
        line.scrollIntoView({ block: 'center' });
        const { top, height } = line.getBoundingClientRect();
        return top + height / 2;
      }, passage);
      await screen.wait(200);
      await page.mouse.move(margin.x + 80, y);
      await page.mouse.click(margin.x + 80, y);
      await page.keyboard.type(`note ${passage}`);
      await page.keyboard.press('Enter');
      await until(async () => (await notesOn(reader, paper)).some((n) => n.note === `note ${passage}`), `the note on passage ${passage} is saved`);
    }
    const notes = await notesOn(reader, paper);
    assert.deepEqual(notes.map((n) => n.place.from[0]).sort(), [2, 5]);
  });

  browserTest('that arrive late do not move the page or the spot', async (reader) => {
    const paper = await reader.addPaper();
    for (let i = 0; i < 20; i++) {
      await reader.addNote(paper, `A note that takes two or three lines on a phone, number ${i}`, { passage: i * 2 + 1, from: 2, to: 4 });
    }
    for (const desktop of [false, true]) {
      const screen = await (await reader.device({ desktop })).open(paper);
      await screen.tapSentence(40);
      await screen.wait(2200);
      await screen.pause();
      const spot = await screen.spot();
      for (let i = 0; i < 3; i++) {
        await screen.reload();
        await screen.page.waitForSelector('.rd-note');
        await screen.wait(500);
        await screen.assertSpot(spot);
        await screen.assertVisible('a note pushed the spot off the screen');
      }
      await screen.scrollTo(0.3);
      await screen.wait(1000);
      const top = await screen.pageTop();
      await screen.reload();
      await screen.page.waitForSelector('.rd-note');
      await screen.wait(2000);
      const now = await screen.pageTop();
      assert(top.block === now.block && Math.abs(top.part - now.part) < 0.07, `${JSON.stringify(top)} became ${JSON.stringify(now)}`);
    }
  });

  browserTest('one that could not be saved is sent from any page', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    reader.services.refuses = (req, pathname) => req.method === 'PUT' && pathname.includes('/notes/');
    await screen.select(3, 10, 60);
    await screen.button('Comment').click();
    await page.keyboard.type('keep me');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.rd-note.is-unsaved');
    await page.evaluate(() => (location.hash = '#/library'));
    await page.getByText('not all saved yet').waitFor();
    reader.services.refuses = () => false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const [note] = await waitForNotes(reader, paper, 1);
    assert.equal(note.note, 'keep me');
    await until(async () => (await page.getByText('not all saved yet').count()) === 0, 'the message goes');
  });

  browserTest('what was said is kept when the phone closes the app during the recording', async (reader) => {
    reader.services.hears = SPOKEN;
    const paper = await reader.addPaper();
    const device = await reader.device();
    const screen = await device.open(paper);
    await screen.tapSentence(6);
    await screen.button('Voice note here').click();
    await screen.talk(1000);
    await screen.wait(700);
    await screen.hide(true);
    await screen.wait(300);
    assert.equal(await screen.page.locator('.rd-note.is-listening').count(), 1, 'the recording is over already');
    await screen.close();
    // Even when the app opens on another page
    await device.visit('library');
    const [note] = await waitForNotes(reader, paper, 1);
    assert.equal(note.note, SPOKEN);
  });

  browserTest('a call saves the one that is being spoken first', async (reader) => {
    reader.services.hears = SPOKEN;
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(6);
    await screen.button('Voice note here').click();
    // Still talking when the call begins
    await screen.talk(6000);
    await screen.wait(900);
    await screen.page.locator('.call-button:visible').first().click();
    await until(async () => (await screen.page.locator('.rd-note.is-listening').count()) === 0, 'the note is finished at once', 1500);
    const [note] = await waitForNotes(reader, paper, 1);
    assert.equal(note.note, SPOKEN);
    const open = await screen.page.evaluate(() => window.testMicrophones.filter((m) => m.getTracks()[0].readyState === 'live').length);
    assert.equal(open, 1, 'only the call listens');
  });

  browserTest('what was understood shows for a moment when the note is out of sight, and leads there', async (reader) => {
    reader.services.hears = SPOKEN;
    const paper = await reader.addPaper();
    const screen = await (await reader.device()).open(paper);
    const { page } = screen;
    const strip = page.locator('.rd-notice.is-news');
    // One that is in sight needs no message
    await screen.select(4, 10, 60);
    await screen.button('Speak a note').click();
    await screen.talk();
    await waitForNotes(reader, paper, 1);
    await screen.wait(500);
    assert.equal(await strip.count(), 0, 'the message repeats what is on the page');

    await screen.select(3, 10, 60);
    await screen.button('Speak a note').click();
    await screen.talk();
    await screen.scrollTo(0.7);
    await strip.getByText(SPOKEN).waitFor();
    await strip.getByText('Note saved').waitFor();
    await waitForNotes(reader, paper, 2);
    await strip.getByText(SPOKEN).click();
    await screen.wait(700);
    const { y, height } = await page.locator('.rd-note', { hasText: SPOKEN }).first().boundingBox();
    assert(y > 0 && y + height < page.viewportSize().height, `the note is at ${y}`);
    assert.equal(await strip.count(), 0);
  });

  browserTest('a deleted one comes back with its answers', async (reader) => {
    const paper = await reader.addPaper();
    await reader.addNote(paper, 'Is this per bead?', { passage: 3, from: 0, to: 3 });
    const [mine] = await notesOn(reader, paper);
    const answer = { quote: mine.quote, note: 'Yes, see the table.', place: mine.place, by: 'ai', lab: 'md', replyTo: mine.id };
    await reader.api(`papers/${paper}/notes/${reader.id}-answer`, { method: 'PUT', body: answer });
    const before = await notesOn(reader, paper);
    const screen = await (await reader.device({ desktop: true })).open(paper);
    const { page } = screen;
    page.on('dialog', (dialog) => dialog.accept());
    await screen.button('Delete this note and its answers').click();
    await waitForNotes(reader, paper, 0);
    await screen.button('Undo').click();
    const now = await waitForNotes(reader, paper, 2);
    const told = (list) => list.map(({ id, note, quote, place, by, lab, replyTo }) => ({ id, note, quote, place, by, lab, replyTo })).sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(told(now), told(before));
    await page.locator('.rd-note', { hasText: 'Is this per bead?' }).waitFor();
  });

  browserTest('a deleted one with a formula is named with the formula drawn', async (reader) => {
    const paper = await reader.addPaper();
    await reader.addNote(paper, 'check $d_k$ here', { passage: 3, from: 0, to: 3 });
    const screen = await (await reader.device({ desktop: true })).open(paper);
    screen.page.on('dialog', (dialog) => dialog.accept());
    await screen.page.locator('.rd-note', { hasText: 'check' }).click();
    await screen.button('Delete this note').click();
    const formula = screen.page.locator('.rd-notice.is-news .katex');
    await formula.waitFor();
    // Within its line, index and all
    const { line, index } = await formula.evaluate((el) => ({
      line: el.closest('.rd-news-words > span').getBoundingClientRect().height,
      index: el.querySelector('.msupsub .mathnormal').getBoundingClientRect().width,
    }));
    assert(line < 40, `the words take ${line} pixels`);
    assert(index > 2, 'the index is missing');
  });

  browserTest('written beside a gap between two paragraphs, at the nearest line', async (reader) => {
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true, context: { viewport: { width: 1440, height: 900 } } })).open(paper);
    const { page } = screen;
    const margin = await page.locator('.rd-margin').boundingBox();
    const y = await page.evaluate(() => {
      const edge = (passage, side) => [...document.querySelectorAll(`.rd-run[data-segment="${passage}"]`)].at(side === 'top' ? 0 : -1).getBoundingClientRect()[side];
      // Passages 1 and 2 are one paragraph, and 3 begins the next
      return (edge(2, 'bottom') + edge(3, 'top')) / 2;
    });
    await page.mouse.move(margin.x + 80, y);
    await page.mouse.click(margin.x + 80, y);
    await page.locator('.rd-note-writing textarea').waitFor();
    await page.keyboard.type('between the lines');
    await page.keyboard.press('Enter');
    const [note] = await waitForNotes(reader, paper, 1);
    assert([2, 3].includes(note.place.from[0]), JSON.stringify(note.place));
  });
});
