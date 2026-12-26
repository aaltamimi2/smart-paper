// AI labs that read along: they write in the margin, argue, answer the reader, and stop.

import assert from 'node:assert/strict';
import { longPaper } from './support/paper.js';
import { browserTest, browserTests, until } from './support/app.js';

const PAPER = longPaper('').segments;
const NAMES = ['Van Lehn lab', 'DFT lab', 'AI lab'];
const ON = { settings: { labsOn: true } };

const quoteOf = (passage) => PAPER[passage].displayText.split(' ').slice(2, 8).join(' ');
const labOf = (messages) => NAMES.find((name) => messages[0].content.startsWith(`You are the "${name}"`));
const isReading = (messages) => messages[1].content.startsWith('THE PAPER');

/** Their button on a computer, and a row of the reader's menu on a phone */
const openLabs = async (screen) => {
  const button = screen.page.getByRole('button', { name: /^AI readers/ });
  if (!(await button.isVisible())) await screen.button('More').click();
  await button.click();
};

/** Labs that leave two notes each, and answer whatever they are shown. `read` and `answered` count their turns. */
function lively() {
  const labs = { read: [], answered: [], seen: [] };
  labs.answers = (messages) => {
    const lab = labOf(messages);
    if (isReading(messages)) {
      labs.read.push(lab);
      const first = 2 + NAMES.indexOf(lab) * 10;
      const notes = [first, first + 20].map((passage) => ({ passage, quote: quoteOf(passage), note: `${lab} doubts passage ${passage}.` }));
      return JSON.stringify({ notes });
    }
    labs.answered.push(lab);
    labs.seen.push(messages[1].content);
    const threads = messages[1].content.match(/=== THREAD \d+/g).map((t) => Number(t.slice(11)));
    return JSON.stringify({ answers: threads.map((thread) => ({ thread, text: `${lab} answers, turn ${labs.answered.length}.` })) });
  };
  return labs;
}


/** Waits until the labs have had nothing to do for a while */
async function untilQuiet(labs) {
  let last = -1;
  await until(async () => {
    const now = labs.read.length + labs.answered.length;
    const isQuiet = now > 0 && now === last;
    last = now;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return isQuiet;
  }, 'the labs come to an end', 60_000);
}

browserTests('AI labs', () => {
  for (const desktop of [true, false]) {
    browserTest(`read, argue and answer the reader on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const labs = lively();
      reader.services.answers = labs.answers;
      const paper = await reader.addPaper();
      const screen = await (await reader.device({ desktop })).open(paper);
      const { page } = screen;
      await screen.wait(800);
      assert.equal(reader.services.asked.length, 0, 'nothing is asked before they are switched on');

      await openLabs(screen);
      await page.getByRole('switch', { name: 'AI readers' }).check();
      await page.locator('.rd-thread').first().waitFor();
      await page.keyboard.press('Escape');
      await untilQuiet(labs);
      assert.deepEqual(labs.read.toSorted(), NAMES.toSorted(), 'each reads the paper once');
      assert(labs.answered.length <= 9, `${labs.answered.length} turns to answer`);
      assert.equal(await page.locator('.rd-thread').count(), 6);
      const { notes } = await reader.notebook(paper);
      const own = notes.find((n) => n.lab === 'dft' && !n.replyTo);
      assert.deepEqual(own.place, { from: [12, 2], to: [12, 7] });
      assert.equal(await page.locator('mark[data-lab="dft"]').first().innerText(), quoteOf(12));

      // The reader answers one of them, and the others join in
      const before = labs.answered.length;
      const thread = page.locator(`.rd-thread[data-note-id="${own.id}"]`);
      await thread.scrollIntoViewIfNeeded();
      await thread.locator('.rd-thread-foot button').first().click();
      await thread.getByRole('button', { name: 'Answer', exact: true }).click();
      await page.keyboard.type('Is the functional really the problem?');
      await thread.getByRole('button', { name: 'Done' }).click();
      await until(() => labs.answered.length > before, 'a lab answers the reader');
      await untilQuiet(labs);
      const answers = (await reader.notebook(paper)).notes.filter((n) => n.replyTo === own.id);
      const mine = answers.findIndex((n) => !n.by);
      assert.equal(answers[mine].note, 'Is the functional really the problem?');
      const after = answers.length - mine - 1;
      assert(after >= 2 && after <= 4, `${after} answers to the reader`);
      assert(labs.seen.at(-1).includes('The researcher: Is the functional'));

      // A visit later costs nothing, and shows the same
      const asked = reader.services.asked.length;
      await screen.reload();
      await page.locator('.rd-thread').first().waitFor();
      await screen.wait(1500);
      assert.equal(reader.services.asked.length, asked);
      assert((await page.locator(`.rd-thread[data-note-id="${own.id}"]`).innerText()).includes('Is the functional really the problem?'));
    });
  }

  browserTest('answer a note of the reader, and leave when they are switched off', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true, settings: { labsOn: true, labs: ['ai'] } })).open(paper);
    const { page } = screen;
    await untilQuiet(labs);
    assert.deepEqual([labs.read, labs.answered], [['AI lab'], []], 'a lab alone does not answer itself');
    await screen.select(3, 10, 60);
    await screen.button('Comment').click();
    await page.keyboard.type('Would more data help?');
    await page.keyboard.press('Enter');
    const thread = page.locator('.rd-thread', { hasText: 'Would more data help?' });
    await thread.getByText('AI lab answers').waitFor();
    assert(labs.seen[0].includes('you have to'), 'a note that nobody else can answer has to be answered');
    await untilQuiet(labs);
    assert.equal(labs.answered.length, 1);

    await openLabs(screen);
    await page.getByRole('switch', { name: 'AI readers' }).uncheck();
    await page.locator('.rd-note', { hasText: 'Would more data help?' }).waitFor();
    assert.equal(await page.locator('.rd-page [data-lab]').count(), 0);
  });

  browserTest('try again when the AI fails, and do not lose the page', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    reader.services.aiRefuses = 429;
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true, ...ON })).open(paper);
    await openLabs(screen);
    const alert = screen.page.locator('.labs-problem');
    await alert.waitFor();
    assert.equal((await alert.innerText()).match(/try again/gi).length, 1);
    const asked = reader.services.asked.length;
    await screen.wait(1500);
    assert.equal(reader.services.asked.length, asked, 'it does not try on and on');
    reader.services.aiRefuses = 0;
    await alert.getByRole('button').click();
    await untilQuiet(labs);
    assert.equal(labs.read.length, 3);
  });

  browserTest('do not move the page of someone who reads while they write', async (reader) => {
    const labs = lively();
    let letGo;
    const held = new Promise((resolve) => (letGo = resolve));
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper();
    const device = await reader.device();
    // As in Safari, which doesn't keep the text in place by itself
    await device.context.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        document.head.append(Object.assign(document.createElement('style'), { textContent: '.rd-scroll { overflow-anchor: none }' }));
      });
    });
    await device.context.route('**/labs/**', async (route) => (await held, route.continue()));
    const screen = await device.open(paper);
    await openLabs(screen);
    await screen.page.getByRole('switch', { name: 'AI readers' }).check();
    await screen.page.keyboard.press('Escape');
    await screen.scrollTo(0.7);
    await screen.wait(600);
    const before = await screen.pageTop();
    letGo();
    await untilQuiet(labs);
    const after = await screen.pageTop();
    assert.equal(after.block, before.block);
    assert(Math.abs(after.part - before.part) < 0.05, JSON.stringify({ before, after }));
    assert.equal(await screen.page.locator('.rd-thread').count(), 6);
  });

  browserTest('keep the sentence that is read aloud in sight on a phone while they write', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper();
    const screen = await (await reader.device(ON)).open(paper);
    await screen.tapSentence(24);
    for (let i = 0; i < 6; i++) {
      await screen.wait(900);
      await screen.assertVisible(`off the screen after ${labs.read.length + labs.answered.length} turns`);
    }
    await untilQuiet(labs);
    assert(await screen.isPlaying());
    await screen.pause();
    const spot = await screen.spot();
    assert(spot.passage >= 24, `the voice went on from passage ${spot.passage}`);
    await screen.assertVisible('off the screen at the end');
  });

  browserTest('show their note when the words they underlined are tapped, and leave the voice and the page alone', async (reader) => {
    // Two of them write about the same words
    reader.services.answers = (messages) => {
      const lab = labOf(messages);
      if (!isReading(messages)) {
        // The lab that finished first has the first thread
        const thread = 1 + messages[1].content.split(/=== THREAD \d+/).slice(1).findIndex((t) => t.includes('Van Lehn lab has doubts'));
        return JSON.stringify({ answers: lab === 'DFT lab' && thread ? [{ thread, text: 'The functional matters more.' }] : [] });
      }
      return JSON.stringify({ notes: [{ passage: lab === 'AI lab' ? 30 : 2, quote: quoteOf(lab === 'AI lab' ? 30 : 2), note: `${lab} has doubts. ${'More runs would settle it. '.repeat(6)}` }] });
    };
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ ...ON })).open(paper);
    const { page } = screen;
    await page.locator('.rd-thread', { hasText: 'answer from DFT lab' }).waitFor();
    await screen.wait(1500);
    const words = page.locator('mark[data-lab]').first();
    const scrollTo = (at) =>
      words.evaluate((el, at) => {
        const box = el.closest('.rd-scroll');
        box.scrollTop += el.getBoundingClientRect().top - at * innerHeight;
      }, at);
    await scrollTo(0.6);
    await screen.wait(400);
    const now = async () => ({ spot: await screen.spot(), top: await page.locator('.rd-scroll').evaluate((el) => el.scrollTop) });
    const before = await now();
    await words.click();
    const strip = page.getByRole('region', { name: 'What the AI readers wrote here' });
    await strip.getByText('Van Lehn lab has doubts').waitFor();
    await strip.getByText('DFT lab has doubts').waitFor();
    await strip.getByText('2 notes on these words').waitFor();
    assert.equal(await strip.locator('article').count(), 2);
    assert(!(await screen.isPlaying()));
    assert.deepEqual(await now(), before);
    // Wherever the words stand, upright or on its side, they stay in sight
    const seesWords = async (where) => {
      const marked = page.locator(`[data-note="${await words.getAttribute('data-note')}"]`);
      const covered = await marked.evaluateAll((els) => els.flatMap((el) => [...el.getClientRects()]).filter((r) => !document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('mark')).length);
      assert.equal(covered, 0, `the strip lies over the words ${where}`);
      const box = await strip.boundingBox();
      assert(box.y > 50 && box.height > 70, `the strip is at ${box.y}, ${box.height} high, ${where}`);
    };
    await seesWords('low on the page');
    for (const at of [0.4, 0.15]) {
      await page.keyboard.press('Escape');
      await strip.waitFor({ state: 'detached' });
      await scrollTo(at);
      await screen.wait(400);
      await words.click();
      await strip.waitFor();
      await seesWords(`at ${at} of the paper`);
    }
    // Going to the note leaves the strip, and the note opens on the page with its answers
    await page.keyboard.press('Escape');
    await strip.waitFor({ state: 'detached' });
    await words.click();
    await strip.getByRole('button', { name: 'Show with 1 answer' }).click();
    await strip.waitFor({ state: 'detached' });
    const answer = page.getByText('The functional matters more.');
    await answer.waitFor();
    await until(async () => {
      const box = await page.locator('.rd-thread', { has: answer }).boundingBox();
      return box.y > 0 && box.y < 400;
    }, 'the note is in sight');

    // On its side the phone has a margin, and the note opens there at its line. Nothing lies over the text.
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 844, height: 390 });
    await screen.wait(500);
    await scrollTo(0.45);
    await screen.wait(400);
    await words.click();
    const card = page.locator(`.rd-thread[data-note-id="${await words.getAttribute('data-note')}"]`);
    await until(async () => {
      const [line, note] = [await words.boundingBox(), await card.boundingBox()];
      return note.x > line.x && Math.abs(note.y - line.y) < 60;
    }, 'the note is beside its words');
    assert.equal(await card.locator('.is-folded').count(), 0);
    assert.equal(await strip.count(), 0);

    // In a wide margin the note is there to read already, so it is only pointed out
    const wide = await (await reader.device({ desktop: true, ...ON })).open(paper);
    const mark = wide.page.locator('mark[data-lab="ai"]').first();
    await mark.scrollIntoViewIfNeeded();
    await wide.wait(500);
    await mark.click();
    await wide.wait(400);
    assert.equal(await wide.page.locator('.lab-strip').count(), 0);
    assert(await wide.page.locator('.rd-thread[data-lab="ai"]').evaluate((el) => el.getAnimations().length > 0));
    assert(!(await wide.isPlaying()));
  });

  browserTest('have their notes in Watch too, a line each, that open there', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper();
    const screen = await (await reader.device(ON)).open(paper);
    const { page } = screen;
    await page.locator('.rd-thread').first().waitFor();
    await untilQuiet(labs);
    await screen.show('Watch');
    const lines = page.locator('.vd .lab-line');
    assert.equal(await lines.count(), 6);
    assert.equal(await page.locator('.vd mark[data-lab="dft"]').first().innerText(), quoteOf(12));
    assert.equal(await page.locator('.vd').getByText('answers, turn').count(), 0, 'what they answered each other has no room');
    const line = page.locator('.vd .lab-line[data-lab="vanlehn"]').first();
    assert.match(await line.innerText(), /^Van Lehn lab Van Lehn lab doubts passage 2/);
    await line.click();
    const strip = page.getByRole('region', { name: 'What the AI readers wrote here' });
    await strip.getByText('Van Lehn lab doubts passage 2').waitFor();
    assert.equal(await page.locator('.vd-scroll').count(), 1, 'it left the video');
    const [box, controls] = [await strip.boundingBox(), await page.locator('.vd-controls').boundingBox()];
    assert(box.y + box.height <= controls.y, 'it lies over the controls');
  });

  browserTest('have a menu that fits on a phone on its side', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper();
    for (const [width, height] of [[667, 375], [750, 342], [844, 390]]) {
      const screen = await (await reader.device({ ...ON, context: { viewport: { width, height } } })).open(paper);
      await openLabs(screen);
      const menu = await screen.page.locator('.labs-menu').evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { isWhole: el.scrollHeight <= el.clientHeight + 1, fits: left >= 0 && right <= innerWidth };
      });
      assert.deepEqual(menu, { isWhole: true, fits: true }, `at ${width} by ${height}`);
      assert.equal(await screen.page.locator('.labs-row').count(), 3);
      await screen.close();
    }
  });

  browserTest('wait with the reader’s own Word file until they may read it', async (reader) => {
    const labs = lively();
    reader.services.answers = labs.answers;
    const paper = await reader.addPaper(undefined, { sourceRef: 'draft.docx' });
    const screen = await (await reader.device({ desktop: true, ...ON })).open(paper);
    await screen.wait(1000);
    assert.equal(reader.services.asked.length, 0);
    await openLabs(screen);
    await screen.button('Let them read it').click();
    await untilQuiet(labs);
    assert.equal(labs.read.length, 3);
  });

  for (const desktop of [true, false]) {
    browserTest(`can be described, read, changed and removed in Settings on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const persona = '## Who they are\nThey run **NMR** and nothing else.\n\n## What they ask\n- Was it measured?';
      const asked = [];
      reader.services.answers = (messages) => {
        const [{ content }] = messages;
        if (content.startsWith('A researcher has AI readers')) return JSON.stringify({ name: 'NMR lab', about: 'What can be measured in a tube', persona });
        asked.push(messages);
        if (!isReading(messages)) return JSON.stringify({ answers: [] });
        return JSON.stringify({ notes: [{ passage: 3, quote: quoteOf(3), note: 'Nobody measured this.' }] });
      };
      const paper = await reader.addPaper();
      const device = await reader.device({ desktop, settings: { labsOn: true, labs: [] } });
      const screen = await device.open(paper);
      const { page } = screen;
      const dialog = page.getByRole('dialog', { name: /^(Settings|Edit )/ });
      const button = (name) => dialog.getByRole('button', { name });

      await openLabs(screen);
      assert.equal(await page.locator('.labs-row input:checked').count(), 0);
      await page.getByRole('button', { name: 'Add or edit readers' }).click();
      // The three that come with the app have a persona to read
      await button(/DFT lab/).click();
      await dialog.getByRole('heading', { name: 'What they ask' }).waitFor();
      await dialog.getByText('Which functional, basis set').waitFor();
      await button('All readers').click();

      // What was typed isn't lost by a slip
      await button('Describe a new reader').click();
      await dialog.getByRole('textbox').fill('An NMR spectroscopist');
      page.once('dialog', (d) => d.dismiss());
      await page.keyboard.press('Escape');
      assert.equal(await dialog.getByRole('textbox').inputValue(), 'An NMR spectroscopist');
      await button('Add reader').click();
      await dialog.getByRole('heading', { name: 'NMR lab' }).waitFor();
      assert.equal(await dialog.locator('strong', { hasText: 'NMR' }).count(), 1, 'the persona is set as text');
      const colour = await dialog.getByRole('heading', { name: 'NMR lab' }).evaluate((el) => getComputedStyle(el).color);

      // It reads the open paper at once, in the same colour, and every later one
      const note = page.locator('.rd-thread', { hasText: 'Nobody measured this.' });
      await note.waitFor({ state: 'attached' });
      assert.match(asked[0][0].content, /They run \*\*NMR\*\*/);
      await button('Edit').click();
      await dialog.getByLabel('Name').fill('Spectroscopy');
      await dialog.getByLabel('Persona, in Markdown').fill('They only ask.');
      await button('Save').click();
      await dialog.getByText('They only ask.').waitFor();
      await button('Close').click();
      await note.getByText('Spectroscopy').waitFor();
      assert.equal(await note.locator('.rd-note-by').first().evaluate((el) => getComputedStyle(el).color), colour);

      const second = await reader.addPaper();
      const elsewhere = await (await reader.device({ desktop: !desktop, settings: { labsOn: true, labs: [] } })).open(second);
      await elsewhere.page.locator('.rd-thread', { hasText: 'Spectroscopy' }).waitFor({ state: 'attached' });
      assert.match(asked.at(-1)[0].content, /They only ask\./);
      const before = asked.length;

      // Removed, it takes its notes from sight and costs nothing more, and it can come back
      await openLabs(screen);
      await page.getByRole('button', { name: 'Add or edit readers' }).click();
      await button(/Spectroscopy/).click();
      await button('Remove').click();
      await button('Bring back Spectroscopy').waitFor();
      await note.waitFor({ state: 'detached' });
      await button('Bring back Spectroscopy').click();
      await note.waitFor({ state: 'attached' });
      assert.equal(asked.length, before);
    });
  }

  for (const [name, desktop, size] of [['a computer', true], ['a phone', false], ['a phone on its side', false, { width: 667, height: 375 }]]) {
    browserTest(`are switched on, picked and edited in Settings on ${name}`, async (reader) => {
      const paper = await reader.addPaper();
      const { page } = await (await reader.device({ desktop })).open(paper);
      if (size) await page.setViewportSize(size);
      await openLabs({ page, button: (label) => page.getByRole('button', { name: label }) });
      await page.getByRole('button', { name: 'Add or edit readers' }).click();
      const dialog = page.getByRole('dialog');
      const tick = dialog.getByLabel('DFT lab takes part');
      const isOn = dialog.getByRole('switch', { name: /^AI readers/ });
      assert.equal(await isOn.isChecked(), false);
      assert.equal(await tick.isDisabled(), true);
      await isOn.check();
      await tick.uncheck();

      // The way out of the form is on the screen from the start, below a persona of any length
      await dialog.getByRole('button', { name: /^DFT lab/ }).click();
      await dialog.getByRole('button', { name: 'Edit' }).click();
      await dialog.getByRole('heading', { name: 'Edit DFT lab' }).waitFor();
      assert.equal(await dialog.getByRole('tab').count(), 0);
      const [save, sheet] = [await dialog.getByRole('button', { name: 'Save' }).boundingBox(), await dialog.boundingBox()];
      assert.ok(save.y + save.height <= Math.min(sheet.y + sheet.height, page.viewportSize().height), 'Save is in sight');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await dialog.getByRole('button', { name: 'All readers' }).click();
      assert.equal(await tick.isChecked(), false);

      // The menu in a paper says the same
      await dialog.getByRole('button', { name: 'Close' }).click();
      await openLabs({ page, button: (label) => page.getByRole('button', { name: label }) });
      assert.equal(await page.locator('.labs-row input:checked').count(), 2);
    });
  }

  browserTest('say why there can be no thirteenth', async (reader) => {
    reader.services.answers = () => JSON.stringify({ name: 'NMR lab', about: 'Tubes', persona: '## Who they are\nThey run NMR.' });
    for (let i = 0; i < 9; i++) await reader.api('readers', { method: 'POST', body: { description: `Number ${i}`, provider: 'openrouter' } });
    const page = await (await reader.device()).visit('library');
    await page.getByRole('button', { name: 'Account and settings' }).click();
    await page.getByRole('tab', { name: 'AI readers' }).click();
    await page.getByText('You have 12 readers, which is the most there can be.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Describe a new reader' }).count(), 0);
  });
});
