// Notes that the reader asks the AI to leave for their coding agents: kept for real, shown with where they are.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';

const TEX = 'S_{ij}=\\frac{1}{1+(\\frac{r_{ij}}{r_{0}})^{6}}';
const NOTE = `Test whether weighted sampling suits our work, with contacts $${TEX}$ at 10 Å.`;
const ANSWER = `It asks whether to test it.\n<for-agents>\n${NOTE}\n</for-agents>`;
const REPO = { NOTES_REPO: 'me/library', NOTES_FOLDER: 'projects', NOTES_PUBLIC: 'true' };

const notesOf = async (reader, paper) => (await reader.api(`papers/${paper}/notebook`)).notes;

async function putInProject(reader, papers) {
  const id = `${reader.id}-project`;
  await reader.api('projects', { method: 'POST', body: { id, name: 'Membranes' } });
  for (const paper of papers) await reader.api(`projects/${id}/papers/${paper}`, { method: 'PUT' });
}

browserTests('Notes for the coding agents', () => {
  for (const desktop of [false, true]) {
    browserTest(`are kept from a chat, and it says that they are not on GitHub, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      reader.services.answers = ANSWER;
      reader.services.settings = REPO;
      const paper = await reader.addPaper();
      await putInProject(reader, [paper]);
      const screen = await (await reader.device({ desktop })).open(paper);
      const { page } = screen;
      await page.click('.pb-chat-button');
      await page.fill('.pb-compose textarea', 'Add a note to our GitHub for our coding agents');
      await page.click('.pb-send');
      const card = page.locator('.agent-note');
      await card.waitFor();
      await card.locator('.katex').first().waitFor();
      await card.locator('.agent-note-state[data-state=off]').waitFor();
      assert.match(await card.locator('.agent-note-state').textContent(), /Saved in the app, but not on GitHub yet/);
      assert(!(await page.locator('.pb-messages').textContent()).includes('for-agents'));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is too wide');
      const [note] = await notesOf(reader, paper);
      assert.deepEqual([note.note, note.by, note.forAgents], [NOTE, 'ai', true]);

      // Copied text has the formula as TeX, not letter by letter
      const copied = await page.evaluate(() => {
        const text = document.querySelector('.agent-note .katex').closest('p, div');
        window.getSelection().selectAllChildren(text);
        const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
        text.dispatchEvent(event);
        return event.clipboardData.getData('text/plain');
      });
      assert.equal(copied.replace(/\s+/g, ' ').trim(), NOTE);

      // It is still there for the next visit
      await page.reload();
      await page.click('.pb-chat-button');
      await card.waitFor();
    });
  }

  browserTest('are kept from a call, which the AI is told truthfully', async (reader) => {
    let told = '';
    reader.services.settings = REPO;
    reader.services.answers = (messages) => {
      const last = messages.at(-1);
      if (last.role === 'tool') {
        told = String(last.content);
        return 'I saved that for your agents.';
      }
      if (String(messages[0].content).startsWith('You write the record')) return '**Thoughts**\n- None.';
      return { tools: [['save_note', { note: 'Try weighted sampling on our membranes.', for_agents: true }]] };
    };
    const paper = await reader.addPaper();
    await putInProject(reader, [paper]);
    const screen = await (await reader.device()).open(paper);
    await screen.tapSentence(2);
    await screen.wait(1500);
    await screen.page.locator('.call-button:visible').first().click();
    await until(async () => /Listening/.test((await screen.page.locator('.call-words').first().textContent({ timeout: 1000 }).catch(() => '')) ?? ''), 'the call listens', 25_000);
    reader.services.hears = 'Leave a note for my coding agents to try this.';
    await screen.talk();
    const [note] = await until(async () => {
      const notes = await notesOf(reader, paper);
      return notes.length && notes;
    }, 'the note is saved', 20_000);
    assert.equal(note.forAgents, true);
    await until(() => told, 'the AI hears what became of it');
    assert.match(told, /not on GitHub/);
  });

  browserTest('are kept from a question across a project', async (reader) => {
    reader.services.answers = ANSWER.replace('10 Å.', '10 Å [S1].');
    reader.services.settings = REPO;
    const paper = await reader.addPaper();
    await putInProject(reader, [paper]);
    const page = await (await reader.device({ desktop: true })).visit('library');
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByText('Membranes').first().click();
    const question = page.getByPlaceholder(/^Ask about/).first();
    await question.fill('Leave a note for my agents');
    await question.press('Enter');
    await page.locator('.project-ask .agent-note .agent-note-state[data-state=off]').waitFor();
    assert.equal((await notesOf(reader, paper))[0].forAgents, true);
  });
});
