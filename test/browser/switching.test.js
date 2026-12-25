// Another paper is opened while something about the first one is still under way.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const notebookOf = (reader, paper) => reader.api(`papers/${paper}/notebook`);
const openInstead = async (screen, paper) => {
  await screen.page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
  await screen.wait(1000);
};

/** A call whose background check was stopped by closing the page `ago` milliseconds back */
function unfinishedCall(paperId, request, ago) {
  const at = Date.now() - ago;
  const finding = { id: `${paperId}-check`, turnId: 't', kind: 'analysis', request, status: 'working', headline: '', text: '', sources: [], model: '', at, tries: 1 };
  return { id: `${paperId}-call`, paperId, startedAt: at, endedAt: at, updatedAt: at, summary: 'Said', turns: [], findings: [finding] };
}

browserTests('Opening another paper', () => {
  browserTest('leaves a voice note on the paper it was spoken on', async (reader) => {
    reader.services.hears = 'This belongs to the first paper.';
    let writeDown;
    const isWrittenDown = new Promise((resolve) => (writeDown = resolve));
    let isHeard = false;
    reader.services.refuses = async (_, pathname) => {
      if (!pathname.endsWith('/call/listen')) return false;
      isHeard = true;
      await isWrittenDown;
      return false;
    };
    const first = await reader.addPaper();
    const second = await reader.addPaper();
    const screen = await (await reader.device({ desktop: true })).open(first);
    await screen.select(3, 10, 60);
    await screen.button('Speak a note').click();
    await screen.talk();
    await screen.wait(1000);
    await screen.button('Done').click();
    await until(() => isHeard, 'the recording is sent');
    await openInstead(screen, second);
    writeDown();

    const { notes } = await until(async () => {
      const books = [await notebookOf(reader, first), await notebookOf(reader, second)];
      return books.find((b) => b.notes.length);
    }, 'the note is saved');
    assert.equal(notes[0].paperId, first);
    assert.equal(notes[0].note, 'This belongs to the first paper.');
    assert.equal(await screen.page.locator('.rd-note').count(), 0, 'the second paper shows it');
    await openInstead(screen, first);
    await screen.page.waitForSelector('.rd-note.is-saved');
  });

  browserTest('goes on with the checks that an earlier visit left, each on its own paper', async (reader) => {
    // The report says which paper the model was asked about
    reader.services.answers = (messages) => {
      const about = JSON.stringify(messages).match(/The (first|second) paper/)?.[1];
      return { tools: [['report', { verdict: 'unclear', headline: `Checked in the ${about}.`, text: 'Nothing was found.', quotes: [] }]] };
    };
    const first = await reader.addPaper(longPaper, { title: 'The first paper' });
    const second = await reader.addPaper(longPaper, { title: 'The second paper' });
    // Too recent to know that it was stopped, so the app waits a few minutes before it starts that one again
    const calls = [unfinishedCall(first, 'Is this so?', 0), unfinishedCall(second, 'And this?', 10 * 60_000)];
    for (const call of calls) await reader.api(`papers/${call.paperId}/calls/${call.id}`, { method: 'PUT', body: call });
    const checkOn = async (paper) => (await notebookOf(reader, paper)).calls[0].findings[0];

    const device = await reader.device({ desktop: true });
    await device.context.clock.install();
    const screen = await device.open(first);
    await openInstead(screen, second);
    await until(async () => (await checkOn(second)).status === 'done', 'the check on the second paper ends');
    assert.equal((await checkOn(second)).headline, 'Checked in the second.');
    await screen.page.clock.fastForward(5 * 60_000);
    await until(async () => (await checkOn(first)).status === 'done', 'the check on the first paper ends');
    assert.equal((await checkOn(first)).headline, 'Checked in the first.');
  });
});
