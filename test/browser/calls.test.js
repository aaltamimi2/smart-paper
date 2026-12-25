// Calls with the AI while a paper is read: the reading waits for the reader, and goes on where it was.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { LAST, longPaper } from './support/paper.js';

const QUESTION = 'What does the error do?';
/** The first words of passage 1, which the answer rests on */
const QUOTE = longPaper('').segments[1].displayText.split(' ').slice(0, 5).join(' ');
/** The answer takes a few seconds to say, and then the reading goes on */
const ANSWERED_MS = 25_000;
/** The heading of the third of eight parts */
const PART_THREE = 18;

/** A model that goes by the last thing it was told */
function pretendModel(messages) {
  const task = String(messages[0].content);
  const last = messages.at(-1);
  const heard = String(last.content);
  if (task.startsWith('You write the record')) return '**Thoughts**\n- It may fail for charged systems (passage 3).';
  if (task.startsWith('You do careful')) return checkClaim(messages);
  if (last.role === 'tool') return /note/i.test(heard) ? 'Noted.' : 'I am looking into that.';
  if (/i think/i.test(heard)) return { tools: [['save_note', { note: heard.split('\n').at(-1) }]] };
  if (/check/i.test(heard)) return { text: 'I will check that.', tools: [['start_background_work', { kind: 'analysis', request: 'Whether this holds' }]] };
  if (/please pause/i.test(heard)) return { tools: [['control_reading', { action: 'pause' }]] };
  if (/part three/i.test(heard)) return { text: 'Going there.', tools: [['control_reading', { action: 'go_to', passage: PART_THREE }]] };
  return `It falls steadily as more trajectories are added. That is what the text says here.\nSOURCES: 1 "${QUOTE}"`;
}

/** Looks in the paper, then calculates, then reports */
function checkClaim(messages) {
  const steps = [
    ['search_this_paper', { query: 'energy mass speed of light' }],
    ['run_code', { code: 'let sum = 0; for (let i = 1; i <= 100; i++) sum += i; print("sum", sum)' }],
    ['report', { verdict: 'mixed', headline: 'One study agrees and one does not.', text: 'The sum is 5050 [S1].', quotes: [{ source: 'S1', words: 'the model learns' }] }],
  ];
  return { tools: [steps[Math.min(2, messages.filter((m) => m.role === 'tool').length)]] };
}

/** A paper that is being read, with a call that listens */
async function startCall(reader, options, { isPaused = false, more } = {}) {
  reader.services.answers = pretendModel;
  const paper = await reader.addPaper(longPaper, more);
  const screen = await (await reader.device(options)).open(paper);
  await screen.tapSentence(2);
  await screen.wait(1500);
  if (isPaused) await screen.pause();
  const spot = await screen.spot();
  await screen.page.locator('.call-button:visible').first().click();
  await waitToListen(screen);
  return { paper, screen, spot };
}

const words = async (screen) => (await screen.page.locator('.call-words').first().textContent({ timeout: 1000 }).catch(() => '')) ?? '';
const waitForWords = (screen, pattern, what, ms) => until(async () => pattern.test(await words(screen)), what, ms);
const waitToListen = (screen) => waitForWords(screen, /Listening/, 'the call listens', ANSWERED_MS);
const waitToSpeak = (screen) => screen.page.waitForSelector('.call-orb.is-speaking', { state: 'attached' });
const waitToRead = (screen) => until(() => screen.isPlaying(), 'the reading goes on', ANSWERED_MS);

async function say(reader, screen, text) {
  reader.services.hears = text;
  await screen.talk();
}

const callOn = async (reader, paper) => (await reader.api(`papers/${paper}/notebook`)).calls[0];
const waitForCall = (reader, paper, ok, what) =>
  until(async () => {
    const call = await callOn(reader, paper);
    return call && ok(call) && call;
  }, what);

const microphones = (screen) => screen.page.evaluate(() => window.testMicrophones.map((m) => m.getTracks()[0].readyState));

browserTests('A call', () => {
  browserTest('answers a question while the reading waits on its word', async (reader) => {
    const { paper, screen } = await startCall(reader);
    assert(await screen.isPlaying(), 'the paper is read while the call listens');
    await say(reader, screen, QUESTION);
    await until(async () => !(await screen.isPlaying()), 'the reading waits');
    const spot = await screen.spot();
    await waitForWords(screen, /falls steadily/, 'the answer is shown');
    await screen.assertSpot(spot, 'the spot moved during the answer');
    await waitToRead(screen);
    const after = await screen.spot();
    assert(after.passage === spot.passage && after.word >= spot.word && after.word - spot.word <= 3, JSON.stringify({ spot, after }));

    const call = await waitForCall(reader, paper, (c) => c.turns.length === 2, 'the call is saved');
    const [question, answer] = call.turns;
    assert.equal(question.text, QUESTION);
    assert.equal(question.place.segmentIndex, spot.passage);
    assert.equal(answer.sources.length, 1);
    assert(!answer.text.includes('SOURCES'));

    await screen.page.locator('.call-button:visible, .call-end:visible').first().click();
    await waitForCall(reader, paper, (c) => /Thoughts/.test(c.summary), 'the call is summed up');
    assert(await screen.isPlaying(), 'hanging up stopped the reading');
    assert.deepEqual(await microphones(screen), ['ended'], 'the microphone is still on');
  });

  browserTest('writes a thought down where it came up', async (reader) => {
    const { paper, screen } = await startCall(reader, { desktop: true });
    await say(reader, screen, 'I think this fails for charged systems.');
    await until(async () => !(await screen.isPlaying()), 'the reading waits');
    const spot = await screen.spot();
    const [note] = await until(async () => {
      const { notes } = await reader.api(`papers/${paper}/notebook`);
      return notes.length && notes;
    }, 'the note is saved');
    assert.match(note.note, /fails for charged/);
    const { from, to } = note.place;
    assert(from[0] === spot.passage && from[1] <= spot.word + 1 && to[1] >= spot.word - 1, JSON.stringify({ note, spot }));
    await screen.page.locator('.rd-note', { hasText: 'fails for charged' }).waitFor();
    await waitToRead(screen);
  });

  browserTest('checks something in the background and tells what it found', async (reader) => {
    const { paper, screen } = await startCall(reader);
    await say(reader, screen, 'Can you check whether that holds?');
    const { findings } = await waitForCall(reader, paper, (c) => c.findings[0]?.status === 'done', 'the check ends');
    assert.equal(findings[0].verdict, 'mixed');
    assert(reader.services.asked.some((messages) => messages.some((m) => m.role === 'tool' && String(m.content).includes('5050'))), 'its code did not run');
    await waitForWords(screen, /agrees and one/, 'it is told', 40_000);
    await waitToRead(screen);
    await screen.page.locator('.call-work').click();
    await screen.page.waitForSelector('.call-finding h3');
  });

  browserTest("does not take the paper's own voice for a question", async (reader) => {
    const { paper, screen } = await startCall(reader);
    // A slow computer may only be at the second word, and two words count as an echo only right after they were said
    await screen.page.waitForFunction(() => window.testSaid.length >= 9);
    const justSaid = await screen.page.evaluate(() => window.testSaid.slice(-9).map(({ text, word }) => text.match(/\S+/g)[word]).join(' '));
    await say(reader, screen, justSaid);
    await until(async () => !(await screen.isPlaying()), 'it listens');
    await waitToRead(screen);
    await screen.wait(500);
    assert.equal(await callOn(reader, paper), undefined, 'something was asked');
  });

  browserTest('does what it is told: pause, continue, go to a part, and stop talking', async (reader) => {
    const { screen } = await startCall(reader);
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await screen.play();
    await waitToListen(screen);
    assert(await screen.isPlaying());
    await say(reader, screen, 'Please pause for a while.');
    await screen.wait(4500);
    assert(!(await screen.isPlaying()), 'it did not stay paused');
    await say(reader, screen, 'Continue.');
    await waitToRead(screen);
    await say(reader, screen, 'Go to part three.');
    await until(async () => (await screen.spot()).passage === PART_THREE, 'it goes there', ANSWERED_MS);
  });

  browserTest('reads on when told to during an answer', async (reader) => {
    const { paper, screen } = await startCall(reader);
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await say(reader, screen, 'Continue.');
    await waitToRead(screen);
    await waitForCall(reader, paper, (c) => c.turns[1]?.interrupted, 'the answer was cut short');
  });

  browserTest('leaves a paused paper paused', async (reader) => {
    const { screen, spot } = await startCall(reader, {}, { isPaused: true });
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await waitToListen(screen);
    await screen.wait(1200);
    assert(!(await screen.isPlaying()));
    await screen.assertSpot(spot);
  });

  browserTest('goes on in the Watch view and in full screen, and closing the page keeps the spot', async (reader) => {
    const { screen } = await startCall(reader, { desktop: true });
    const { page } = screen;
    const assertGoesOn = async (where) => {
      assert.deepEqual(await microphones(screen), ['live'], where);
      assert((await page.locator('.call-strip').count()) > 0, `no call to be seen in ${where}`);
    };
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await screen.show('Watch');
    await assertGoesOn('the Watch view');
    await screen.button('Full screen').click();
    await page.waitForFunction(() => document.fullscreenElement);
    await assertGoesOn('full screen');
    await waitToRead(screen);
    await page.evaluate(() => document.exitFullscreen());
    await screen.show('Read');
    await assertGoesOn('Read');

    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    const spot = await screen.spot();
    await screen.reload();
    await screen.assertSpot(spot, 'after closing the page during an answer');
    assert(!(await screen.isPlaying()));
  });

  browserTest('goes along to the next paper in the queue', async (reader) => {
    const next = await reader.addPaper();
    await reader.api('queue', { method: 'PUT', body: { paperIds: [next] } });
    const { paper, screen } = await startCall(reader);
    await screen.tapSentence(LAST, 'last');
    await screen.page.waitForFunction((id) => location.hash.includes(id), next, { timeout: 60_000 });
    await screen.ready();
    assert.deepEqual(await microphones(screen), ['live']);
    await waitToRead(screen);
    await say(reader, screen, QUESTION);
    const call = await waitForCall(reader, next, (c) => c.turns.length === 2, 'the call is saved with the next paper');
    assert.equal(call.turns[0].place.segmentIndex, (await screen.spot()).passage);
    assert.equal(await callOn(reader, paper), undefined);
  });

  browserTest('takes typed questions too, and stays on when the paper is left', async (reader) => {
    const { paper, screen } = await startCall(reader);
    const { page } = screen;
    await page.click('.pb-chat-button');
    await page.fill('.pb-compose textarea', QUESTION);
    await page.click('.pb-send');
    await page.locator('.pb-answer', { hasText: 'falls steadily' }).first().waitFor();
    await page.getByRole('button', { name: 'Close chat' }).click();
    await page.evaluate(() => (location.hash = '#/library'));
    await page.waitForSelector('.call-floating .call-strip');
    await page.click('.call-floating .call-end');
    await page.waitForSelector('.call-floating', { state: 'detached' });
    await waitForCall(reader, paper, (c) => c.endedAt, 'its end is saved');
  });

  browserTest('says what is wrong, and the reading goes on', async (reader) => {
    const { screen } = await startCall(reader);
    reader.services.aiRefuses = 402;
    await say(reader, screen, QUESTION);
    await waitForWords(screen, /credit/, 'it says that there is no credit');
    await waitToRead(screen);

    // Without a voice of its own it uses the device's
    reader.services.aiRefuses = 0;
    reader.services.aiSpeaks = false;
    await screen.wait(600);
    await say(reader, screen, QUESTION);
    await screen.page.waitForFunction(() => window.testSaid.some(({ text }) => text.includes('falls steadily as more')));
    await waitToRead(screen);
  });

  browserTest('keeps what was asked without a signal, and answers when it is back', async (reader) => {
    const { paper, screen } = await startCall(reader);
    const { context } = screen.device;
    await context.setOffline(true);
    await say(reader, screen, QUESTION);
    await waitForWords(screen, /No signal. Your question is kept/, 'it says that the question is kept');
    await context.setOffline(false);
    await waitForWords(screen, /falls steadily/, 'the answer comes', ANSWERED_MS);
    const call = await waitForCall(reader, paper, (c) => c.turns.length === 2, 'the call has both');
    assert.equal(call.turns[0].text, QUESTION);
    await waitToRead(screen);
  });

  browserTest('speaks with the voice that reads, and with another one when Fish refuses', async (reader) => {
    reader.services.studio = true;
    const { screen } = await startCall(reader);
    const fish = 'fish-audio/s3-pro:free';
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await waitToRead(screen);
    assert.deepEqual([...new Set(reader.services.spoken)], [fish]);

    // Out of requests: another voice says the answer
    reader.services.fishSpeaks = false;
    reader.services.spoken.length = 0;
    await screen.wait(600);
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await waitToRead(screen);
    assert(reader.services.spoken.length > 0 && !reader.services.spoken.includes(fish));
    assert.equal(await screen.wordsSaid(), 0, 'the device had to speak');
  });

  browserTest('never sends an answer about a Word file to Fish', async (reader) => {
    reader.services.studio = true;
    const { screen } = await startCall(reader, {}, { more: { sourceRef: 'my draft.docx' } });
    await say(reader, screen, QUESTION);
    await waitToSpeak(screen);
    await waitToRead(screen);
    assert(reader.services.spoken.length > 0 && !reader.services.spoken.some((model) => model.startsWith('fish-audio/')));
    assert.deepEqual(reader.services.recorded, []);
  });

  browserTest('without leave to use the microphone', async (reader) => {
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('', 'NotAllowedError');
      };
    });
    await screen.play();
    await screen.page.locator('.call-button:visible').first().click();
    await waitForWords(screen, /microphone is off for this site.*try again/, 'it says why');
    assert(await screen.isPlaying());
  });

  browserTest('says so when no words could be made out', async (reader) => {
    const { screen } = await startCall(reader);
    reader.services.hears = '';
    await screen.talk();
    await screen.page.getByText('I didn’t catch that').first().waitFor();
    await waitToRead(screen);
  });
});
