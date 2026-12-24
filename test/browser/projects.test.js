// Projects: papers grouped, their notes and questions gathered, and questions asked across them.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { longPaper } from './support/paper.js';

const TITLES = ['Coarse simulations of lipid membranes', 'Learned force fields for proteins'];

async function createProject(reader, page) {
  const papers = [];
  for (const title of TITLES) papers.push(await reader.addPaper(longPaper, { title }));
  await page.reload();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByText('No projects yet').waitFor();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByPlaceholder('Project name').fill('Membrane review');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'Add papers' }).click();
  for (const title of TITLES) await page.getByRole('checkbox', { name: title }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await until(async () => (await page.locator('.project-row').count()) === 2, 'both papers are in the project');
  return papers;
}

browserTests('Projects', () => {
  for (const desktop of [false, true]) {
    browserTest(`gather notes and answer questions across papers, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const device = await reader.device({ desktop });
      const page = await device.visit('library');
      const [paper] = await createProject(reader, page);
      const projectAddress = page.url();
      await reader.addNote(paper, 'Is this per bead?', { passage: 2, from: 0, to: 3 });
      await page.reload();
      await page.getByText('1 note', { exact: false }).first().waitFor();
      await page.locator('.project-tabs').getByText('Notes').click();
      await page.locator('.note-row', { hasText: 'Is this per bead?' }).waitFor();

      // The answer rests on passages of the papers, and says which
      reader.services.answers = 'They **agree on the method** [S1, S2].\n\n- One adds trajectories [S1].';
      if (!desktop) await page.locator('.tab-ask').click();
      const question = page.getByPlaceholder('Ask about these papers');
      await question.fill('How do their methods differ?');
      await question.press('Enter');
      await page.locator('.project-ask .sources li').first().waitFor();
      const asked = JSON.stringify(reader.services.asked.at(-1));
      for (const text of ['Is this per bead?', ...TITLES]) assert(asked.includes(text), `the AI was not told: ${text}`);

      // A question that fails is not lost
      reader.services.aiRefuses = 401;
      await question.fill('And now?');
      await question.press('Enter');
      await page.waitForSelector('.project-ask .qa-problem');
      assert.equal(await question.inputValue(), 'And now?');

      // A source shows its passage without moving the reading spot
      const spot = reader.savedSpot(paper).spot;
      await page.locator('.project-ask .answer .cite').first().click();
      await page.waitForSelector('.rd-run');
      await page.waitForTimeout(1500);
      assert.deepEqual(reader.savedSpot(paper).spot, spot);
      await page.goBack();
      await page.waitForSelector('.project-page');
      assert.equal(page.url(), projectAddress);
    });
  }

  for (const desktop of [false, true]) {
    browserTest(`bring the reader back from a source to the answer they left, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const device = await reader.device({ desktop });
      const page = await device.visit('library');
      await createProject(reader, page);
      if (!desktop) await page.locator('.tab-ask').click();
      const question = page.getByPlaceholder('Ask about these papers');
      for (const n of [1, 2, 3, 4]) {
        reader.services.answers = `Answer ${n} says this [S1].\n\n${'It goes on for a while, line after line. '.repeat(25)}`;
        await question.fill(`Question ${n}?`);
        await question.press('Enter');
        await page.locator('.exchange', { hasText: `Answer ${n}` }).waitFor();
      }
      const source = page.locator('.exchange', { hasText: 'Question 2?' }).locator('p .cite').first();
      await source.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const top = async () => (await source.boundingBox()).y;
      const before = await top();
      await source.click();
      await page.waitForSelector('.rd-run');
      await page.goBack();
      await source.waitFor();
      await until(async () => Math.abs((await top()) - before) < 3, 'the answer is where it was').catch(async (err) => {
        throw new Error(`${err.message}: from ${before} to ${await top()}`);
      });
      await page.waitForTimeout(700);
      assert(Math.abs((await top()) - before) < 3, 'it moved again');
    });
  }

  browserTest('are renamed and deleted, and their papers stay', async (reader) => {
    const page = await (await reader.device()).visit('library');
    page.on('dialog', (dialog) => dialog.accept());
    await createProject(reader, page);
    await page.getByRole('button', { name: 'Rename project' }).click();
    await page.locator('dialog input').fill('Membranes, part 1');
    await page.locator('dialog').getByText('Save').click();
    await page.getByRole('heading', { name: 'Membranes, part 1' }).waitFor();
    await page.getByRole('button', { name: 'Delete project' }).click();
    await page.getByText('No projects yet').waitFor();
    assert.equal((await reader.api('papers')).papers.length, 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page is wider than the phone');
  });
});
