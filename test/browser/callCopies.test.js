// A call is saved as a whole after every change. Several things can change one at the same time: the call itself, a
// check in its background, the reader in the chat, and another device. None may undo what another one did.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const REPORT = { tools: [['report', { verdict: 'unclear', headline: 'It was looked at.', text: 'Nothing was found.', quotes: [] }]] };
const isCheck = (messages) => String(messages[0].content).startsWith('You do careful');
const isSummary = (messages) => String(messages[0].content).startsWith('You write the record');

const callOn = async (reader, paper) => (await reader.api(`papers/${paper}/notebook`)).calls[0];

/** Puts a call with one check of `status` in the library */
async function saveCall(reader, paper, status, more) {
  const at = Date.now();
  const finding = { id: `${paper}-check`, turnId: 't', kind: 'analysis', request: 'Is this so?', status, headline: '', text: '', sources: [], model: '', at, tries: 1, ...more };
  const call = { id: `${paper}-call`, paperId: paper, startedAt: at, endedAt: at, updatedAt: at, summary: 'Said', turns: [], findings: [finding] };
  await reader.api(`papers/${paper}/calls/${call.id}`, { method: 'PUT', body: call });
}

/** Opens a paper with the chat that has every question */
async function openChat(reader, paper) {
  const screen = await (await reader.device({ desktop: true })).open(paper);
  await screen.show('Watch');
  await screen.page.click('.pb-chat-button');
  screen.page.on('dialog', (dialog) => dialog.accept());
  return screen;
}

async function tryAgain(screen) {
  await screen.button('Open in full').click();
  await screen.button('Try again').click();
  await screen.page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
}

browserTests('A call that several things change', () => {
  browserTest('keeps a check deleted that was deleted while it ran', async (reader) => {
    const paper = await reader.addPaper();
    await saveCall(reader, paper, 'failed', { headline: 'This could not be finished.' });
    const screen = await openChat(reader, paper);
    let goOn;
    const isHeld = new Promise((resolve) => (goOn = resolve));
    reader.services.refuses = (_, pathname) => pathname.endsWith('/call/think') && isHeld.then(() => false);
    reader.services.answers = REPORT;
    await tryAgain(screen);
    await until(async () => (await callOn(reader, paper)).findings[0].status === 'working', 'the check runs again');
    await screen.page.locator('.pb-remove').click();
    await until(async () => !(await callOn(reader, paper)).findings.length, 'the check is deleted');
    goOn();
    await until(() => reader.services.asked.length, 'the check goes on');
    await screen.wait(2500);
    assert.deepEqual((await callOn(reader, paper)).findings, []);
    assert.equal(await screen.page.locator('.exchange').count(), 0);
  });

  browserTest('keeps its summary when a check is tried again right after hanging up', async (reader) => {
    let fails = true;
    reader.services.answers = (messages) => {
      if (isSummary(messages)) return 'What was said.';
      if (isCheck(messages)) {
        if (fails) throw new Error('The model is gone');
        return REPORT;
      }
      return { text: 'I will look into that for you.', tools: [['start_background_work', { kind: 'analysis', request: 'Is this so?' }]] };
    };
    const paper = await reader.addPaper();
    const screen = await openChat(reader, paper);
    const { page } = screen;
    await page.locator('.call-button:visible').first().click();
    await page.fill('.pb-compose textarea', 'Can you check this?');
    await page.click('.pb-send');
    await until(async () => (await callOn(reader, paper))?.findings[0]?.status === 'failed', 'the check fails');
    fails = false;
    // The first thing the model does after that is the summary, and it takes its time
    let isAsked = false;
    let goOn;
    reader.services.refuses = (_, pathname) => {
      if (!pathname.endsWith('/call/think') || isAsked) return false;
      isAsked = true;
      return new Promise((resolve) => (goOn = () => resolve(false)));
    };
    await page.locator('.call-button:visible').first().click();
    await until(() => isAsked, 'the summary is asked for');
    await tryAgain(screen);
    goOn();
    await until(async () => (await callOn(reader, paper)).findings[0].status === 'done', 'the check ends');
    await screen.wait(1500);
    const { findings, summary } = await callOn(reader, paper);
    assert.deepEqual([findings[0].status, summary], ['done', 'What was said.']);
  });

  browserTest('is not checked again when another device did it meanwhile', async (reader) => {
    reader.services.answers = REPORT;
    const paper = await reader.addPaper();
    await saveCall(reader, paper, 'working');
    const device = await reader.device({ desktop: true });
    await device.context.clock.install();
    const screen = await device.open(paper);
    await saveCall(reader, paper, 'done', { headline: 'Done elsewhere.', text: 'Yes.' });
    await screen.page.clock.fastForward(4 * 60_000);
    await screen.wait(2500);
    assert.equal(reader.services.asked.filter(isCheck).length, 0, 'it was checked twice');
    assert.equal((await callOn(reader, paper)).findings[0].headline, 'Done elsewhere.');
  });

  browserTest('is known to the next call about the same paper, also when that one came along from another paper', async (reader) => {
    const first = await reader.addPaper();
    const second = await reader.addPaper(longPaper);
    await saveCall(reader, second, 'done');
    const screen = await openChat(reader, first);
    const { page } = screen;
    await page.locator('.call-button:visible').first().click();
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), second);
    await screen.wait(1500);
    await page.fill('.pb-compose textarea', 'What was that?');
    await page.click('.pb-send');
    const [{ content }] = await until(() => reader.services.asked[0], 'the question is asked');
    assert(/EARLIER CALLS ABOUT THIS PAPER\n.*Said/.test(content), 'the model is not told');
  });
});
