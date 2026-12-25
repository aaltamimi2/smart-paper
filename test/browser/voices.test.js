// Which voice reads a paper, and that each passage is made only once.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper, shortPaper } from './support/paper.js';

/** The silence that plays while a passage is made is a loop. */
const isRecordingOn = (screen) =>
  until(() => screen.page.evaluate(() => window.testAudio && !window.testAudio.loop && window.testAudio.currentTime > 0.3), 'the recording plays', 20_000);
const noticeOf = (screen) => screen.page.locator('.transport-notice').innerText();

browserTests('The reading voice', () => {
  browserTest('each passage is made once, and saved for the other devices', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(shortPaper);
    const screen = await (await reader.device()).open(paper);
    const sent = soundsSentBy(screen.page);
    await screen.play();
    await isRecordingOn(screen);
    await until(() => reader.services.recorded.length === 3, 'the passages ahead are made');
    assert.equal(new Set(reader.services.recorded.map(([, text]) => text)).size, 3);
    assert(reader.services.recorded.every(([service]) => service === 'fish'));
    await until(async () => Object.keys((await savedWith(reader, paper)).audio).length === 3, 'all of them are saved');
    await screen.pause();

    // Again here, and on another device
    await screen.reload();
    await screen.play();
    await isRecordingOn(screen);
    const other = await (await reader.device({ desktop: true })).open(paper);
    await other.play();
    await isRecordingOn(other);
    assert.equal(reader.services.recorded.length, 3, 'a passage was made again');
    // The first one was waited for, so the server answered before it was saved
    assert.deepEqual(sent, ['seg_0'], 'sound was sent back to the server that had made it');
  });

  browserTest('the page sends what the server could not save', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper(shortPaper);
    const screen = await (await reader.device()).open(paper);
    const sent = soundsSentBy(screen.page);
    // A server from before it saved recordings itself
    await screen.page.route('**/api/tts/fish', (route) => {
      const { paperId: _, segmentId: _also, ...known } = route.request().postDataJSON();
      return route.continue({ postData: JSON.stringify(known) });
    });
    await screen.play();
    await isRecordingOn(screen);
    await until(async () => Object.keys((await savedWith(reader, paper)).audio).length === 3, 'all passages are saved');
    assert.equal(sent.length, 3);
    assert.equal(reader.services.recorded.length, 3);
  });

  browserTest('opening another paper orders nothing more until play is pressed there', async (reader) => {
    reader.services.studio = true;
    // Passages say which paper they are from. Those of the long paper are the same in each.
    const named = (name) => (id) => {
      const paper = longPaper(id);
      return { ...paper, segments: paper.segments.map((s) => ({ ...s, spokenText: `${name}${s.index} ${s.spokenText}` })) };
    };
    const ordered = () => reader.services.recorded.map(([, text]) => text.split(' ')[0]);
    const first = await reader.addPaper(named('First'));
    const second = await reader.addPaper(named('Second'));
    const screen = await (await reader.device()).open(first);
    // The next passages are on their way when the other paper is opened. Without the delay from the start, all that
    // the app makes ahead can be there before the count begins.
    reader.services.studioDelay = 1500;
    await screen.tapSentence(30);
    await isRecordingOn(screen);
    const before = ordered().length;
    await until(() => ordered().length >= before + 2, 'two more passages are ordered');
    const spot = await screen.spot();
    const open = async (id) => {
      await screen.page.evaluate((id) => (location.hash = `#/paper/${id}/read`), id);
      await screen.ready();
    };
    await open(second);
    const atSwitch = ordered();
    assert(atSwitch.every((name) => name.startsWith('First')), atSwitch.join(' '));
    const isSaved = async () => Object.keys((await savedWith(reader, first)).audio).length === atSwitch.length;
    await until(isSaved, 'what was on its way is saved with the paper it was ordered for');
    await screen.wait(1500);
    assert.deepEqual(ordered(), atSwitch, 'more was ordered after the first paper was left');

    // Each paper is read from its own place
    await screen.play();
    await isRecordingOn(screen);
    assert.deepEqual(ordered().slice(atSwitch.length, atSwitch.length + 2), ['Second0', 'Second1']);
    await screen.pause();
    await open(first);
    const back = await screen.spot();
    assert(back.passage > spot.passage || (back.passage === spot.passage && back.word >= spot.word), JSON.stringify({ spot, back }));
    await screen.play();
    await isRecordingOn(screen);
    assert.equal(new Set(ordered()).size, ordered().length, 'a passage was ordered twice');
  });

  browserTest('a change of narrator keeps the spot', async (reader) => {
    reader.services.studio = true;
    const paper = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(paper);
    await screen.tapSentence(9);
    await isRecordingOn(screen);
    await screen.wait(900);
    await screen.pause();
    const spot = await screen.spot();
    const { page } = screen;
    const before = reader.services.recorded.length;
    await openSettings(page);
    await page.getByLabel('Narrator').selectOption({ label: 'Aria' });
    await page.getByRole('status').getByText('Saved').waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await screen.ready();
    await screen.assertSpot(spot, 'the highlight moved');
    await screen.play();
    await until(() => reader.services.recorded.length > before, 'the new narrator is asked');
    await isRecordingOn(screen);
    assert((await screen.spot()).passage >= spot.passage);
  });

  browserTest('ElevenLabs reads when it was chosen', async (reader) => {
    reader.services.studio = 'elevenlabs';
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.play();
    await isRecordingOn(screen);
    assert(reader.services.recorded.every(([service]) => service === 'elevenlabs'));
  });

  browserTest('a Word file is never sent to Fish', async (reader) => {
    reader.services.studio = true;
    const screen = await (await reader.device()).open(await reader.addPaper(shortPaper, { sourceRef: 'my draft.docx' }));
    await screen.play();
    await until(async () => (await screen.wordsSaid()) > 5, 'the device voice is heard');
    assert.deepEqual(reader.services.recorded, []);
  });

  browserTest('the device voice takes over when Fish refuses, and says why', async (reader) => {
    reader.services.studio = true;
    reader.services.studioRefuses = true;
    const screen = await (await reader.device()).open(await reader.addPaper());
    await screen.play();
    await until(async () => (await screen.wordsSaid()) > 5, 'the device voice is heard');
    assert.match(await noticeOf(screen), /OpenRouter did not accept your key\. The device voice is reading instead/);
  });

  browserTest('the studio voice comes back with the signal', async (reader) => {
    reader.services.studio = true;
    const device = await reader.device();
    const screen = await device.open(await reader.addPaper());
    await device.context.setOffline(true);
    await screen.play();
    await until(async () => (await screen.wordsSaid()) > 3, 'the device voice steps in', 20_000);
    assert.match(await noticeOf(screen), /device voice is reading instead/);
    await device.context.setOffline(false);
    await isRecordingOn(screen);
    assert.equal(await screen.page.locator('.transport-notice').count(), 0);
  });
});

const savedWith = (reader, paper) => reader.api(`papers/${paper}/audio?voiceId=536d3a5e000945adb7038665781a4aca`);

/** The passages whose sound a page sends to the library */
function soundsSentBy(page) {
  const sent = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/audio')) sent.push(r.postDataJSON().segmentId);
  });
  return sent;
}

async function openSettings(page) {
  await page.evaluate(() => (location.hash = '#/'));
  await page.getByRole('button', { name: /settings/i }).first().click();
}
