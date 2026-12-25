// Projects: papers grouped, their notes and questions gathered, and questions asked across them.

import assert from 'node:assert/strict';
import path from 'node:path';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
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

const pdfFile = async (title) => ({ name: 'dropped.pdf', mimeType: 'application/pdf', buffer: await makePdf(title) });
const isPicture = (req, pathname) => req.method === 'PUT' && pathname.includes('/assets/');

/** Makes a project, with a paper in the library because the app shows an empty library differently */
async function makeProject(reader, name) {
  if (!reader.papers) await reader.addPaper();
  await reader.api('projects', { method: 'POST', body: { id: crypto.randomUUID(), name } });
}

/** Chooses a file, or enters a link, on the page of a project or without one */
async function addNew(page, project, { file, link }) {
  if (!page.url().endsWith('#/library')) await page.goto(`${new URL(page.url()).origin}/#/library`);
  if (project) {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByText(project, { exact: true }).first().click();
    await page.getByRole('button', { name: 'Add papers' }).first().click();
    await page.getByRole('button', { name: 'Add a new paper by link or file' }).click();
  } else {
    await page.getByRole('button', { name: /^add/i }).first().click();
  }
  if (file) return page.setInputFiles('#paper-file-input', file);
  await page.fill('#arxiv-url-input', link);
  await page.getByRole('button', { name: 'Add from arXiv' }).click();
}

const opened = (page) => page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });

/** Each added paper by its file or number: the projects it is in, whether its file is kept, and how many pictures it has */
async function whatIsKept(reader, page) {
  const { papers } = await reader.api('papers');
  const { projects } = await reader.api('projects');
  const added = papers.filter((p) => !p.id.startsWith(reader.id));
  return Object.fromEntries(await Promise.all(added.map(async (p) => {
    const original = await page.context().request.get(`${new URL(page.url()).origin}/api/papers/${p.id}/original`);
    const { assets } = await reader.api(`papers/${p.id}/assets`);
    return [p.sourceRef.replace(/v\d+$/, ''), {
      projects: projects.filter((x) => x.paperIds.includes(p.id)).map((x) => x.name).sort().join(),
      original: original.ok(),
      pictures: Object.keys(assets).length,
    }];
  })));
}

/** Waits until the added papers are in these projects, and files are kept of those that came as a file */
async function assertKept(reader, page, expected) {
  let kept;
  const isRight = async () => {
    kept = await whatIsKept(reader, page);
    return Object.entries(expected).every(([ref, project]) =>
      kept[ref]?.projects === project && kept[ref].original === !/^\d/.test(ref)) && Object.keys(kept).length === Object.keys(expected).length;
  };
  await until(isRight, 'every paper is in its project and its file is kept').catch((err) => {
    throw new Error(`${err.message}: ${JSON.stringify(kept)}`);
  });
  return kept;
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
      await page.locator('.project-ask').getByText('2 sources').click();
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

  browserTest('takes a paper that is not in the library yet, unless the reader says no', async (reader) => {
    const page = await (await reader.device()).visit('library');
    await createProject(reader, page);
    const project = page.url();
    const papersIn = async () => (await reader.api('projects')).projects[0].paperIds.length;
    for (const [wanted, total] of [[true, 3], [false, 3]]) {
      await page.goto(project);
      await page.getByRole('button', { name: 'Add papers' }).click();
      await page.getByRole('button', { name: 'Add a new paper by link or file' }).click();
      const into = page.getByRole('switch', { name: 'Membrane review' });
      assert(await into.isChecked());
      if (!wanted) await into.uncheck();
      await page.setInputFiles('#paper-file-input', { name: `${wanted}.pdf`, mimeType: 'application/pdf', buffer: await makePdf(`A new paper, ${wanted}`) });
      await until(async () => (await reader.api('papers')).papers.some((p) => p.title === `A new paper, ${wanted}`), 'the paper is in the library', 30_000);
      if (wanted) await until(async () => (await papersIn()) === total, 'the paper is in the project');
      await page.waitForFunction(() => location.hash.startsWith('#/paper/'), null, { timeout: 30_000 });
      await page.waitForTimeout(500);
      assert.equal(await papersIn(), total);
    }
  });

  browserTest('the field for a question stays in sight under long answers', async (reader) => {
    const page = await (await reader.device()).visit('library');
    await createProject(reader, page);
    reader.services.answers = 'They agree on the method.\n\n'.repeat(20);
    const id = (await reader.api('projects')).projects[0].id;
    for (const question of ['First?', 'Second?', 'Third?']) await reader.api(`projects/${id}/ask`, { method: 'POST', body: { question } });
    await page.reload();
    await page.locator('.tab-ask').click();
    await page.getByText('Third?').waitFor();
    await page.waitForTimeout(500);
    const inSight = async (what) => {
      const { y, height } = await what.boundingBox();
      return y >= 0 && y + height <= page.viewportSize().height;
    };
    assert(await inSight(page.getByText('Third?')), 'it does not open at the newest question');
    const field = page.getByPlaceholder('Ask about these papers');
    assert(await inSight(field), 'the field is out of sight');
    await page.evaluate(() => document.querySelector('.project-ask').scrollIntoView({ block: 'start' }));
    assert(await inSight(field), 'the field is at the end of all answers');
    assert(await field.evaluate((el) => {
      const { left, width, top, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }), 'something lies over the field');

    for (const size of [page.viewportSize(), { width: 750, height: 340 }]) {
      await page.setViewportSize(size);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
      await page.waitForTimeout(300);
      const under = await page.locator('.project-ask > .link-field').evaluate((el) => {
        const { left, width, bottom } = el.getBoundingClientRect();
        const heights = Array.from({ length: Math.floor((innerHeight - bottom) / 4) }, (_, i) => bottom + 2 + i * 4);
        return heights.filter((y) => document.elementFromPoint(left + width / 2, y)?.closest('.ask-list')).length;
      });
      assert.equal(under, 0, `answers show below the field at ${size.width} by ${size.height}`);
    }
  });

  for (const [what, add, ref] of [
    ['a PDF', async () => ({ file: await pdfFile('Paper one') }), 'paper-one.pdf'],
    ['a Word file', async () => ({ file: path.join(import.meta.dirname, 'files/sample.docx') }), 'diffusion-in-crowded-bilayers.docx'],
    ['a link', async () => ({ link: '2501.10001' }), '2501.10001'],
  ]) {
    browserTest(`have a paper from ${what} also when one of its pictures fails`, async (reader) => {
      reader.services.outside = madeUpArxiv(await makePdf());
      await makeProject(reader, 'Honey');
      const page = await (await reader.device({ desktop: true })).visit('library');
      let failures = 1;
      reader.services.refuses = (req, pathname) => isPicture(req, pathname) && failures-- > 0;
      await addNew(page, 'Honey', await add());
      await opened(page);
      await page.getByText('some of its pictures are only on this device').waitFor();
      await assertKept(reader, page, { [ref]: 'Honey' });
    });
  }

  browserTest('have a new paper also when the app is closed while its pictures are being saved', async (reader) => {
    await makeProject(reader, 'Honey');
    const device = await reader.device({ desktop: true });
    const page = await device.visit('library');
    let letGo;
    const closed = new Promise((resolve) => (letGo = resolve));
    reader.services.refuses = async (req, pathname) => isPicture(req, pathname) && closed.then(() => true);
    await addNew(page, 'Honey', { file: await pdfFile('Paper one') });
    await opened(page);
    const { 'paper-one.pdf': { pictures } } = await assertKept(reader, page, { 'paper-one.pdf': 'Honey' });
    assert.equal(pictures, 0, 'its pictures are still on their way');
    await page.close();
    letGo();
    reader.services.refuses = () => false;
    const later = await device.visit('library');
    await later.getByRole('button', { name: 'Projects', exact: true }).click();
    await later.getByText('Honey', { exact: true }).first().click();
    await later.locator('.project-row', { hasText: 'Paper one' }).waitFor();
    await assertKept(reader, later, { 'paper-one.pdf': 'Honey' });
  });

  browserTest('have each of several new papers before its pictures are saved', async (reader) => {
    reader.services.outside = madeUpArxiv(await makePdf());
    await makeProject(reader, 'Honey');
    const page = await (await reader.device({ desktop: true })).visit('library');
    let letGo;
    const seen = new Promise((resolve) => (letGo = resolve));
    reader.services.refuses = async (req, pathname) => isPicture(req, pathname) && seen.then(() => false);
    await addNew(page, 'Honey', { link: '2501.10000, 2501.10002' });
    const { '2501.10000': first } = await assertKept(reader, page, { '2501.10000': 'Honey' });
    assert.equal(first.pictures, 0, 'its pictures are still on their way');
    letGo();
    await page.getByText('2 papers added').waitFor({ timeout: 60_000 });
    await assertKept(reader, page, { '2501.10000': 'Honey', '2501.10002': 'Honey' });
  });

  browserTest('each get their own paper when a second is added while the pictures of the first are being saved', async (reader) => {
    for (const name of ['Honey', 'Water']) await makeProject(reader, name);
    const page = await (await reader.device({ desktop: true })).visit('library');
    reader.services.refuses = async (req, pathname) => {
      if (isPicture(req, pathname)) await new Promise((resolve) => setTimeout(resolve, 4000));
      return false;
    };
    await addNew(page, 'Honey', { file: await pdfFile('Paper one') });
    await opened(page);
    await addNew(page, 'Water', { file: await pdfFile('Paper two') });
    await page.getByRole('heading', { name: 'Paper two' }).waitFor({ timeout: 30_000 });
    await addNew(page, null, { file: await pdfFile('Paper three') });
    await page.getByRole('heading', { name: 'Paper three' }).waitFor({ timeout: 30_000 });
    await assertKept(reader, page, { 'paper-one.pdf': 'Honey', 'paper-two.pdf': 'Water', 'paper-three.pdf': '' });
  });

  browserTest('each get their own paper when a second is added while the first is still being downloaded', async (reader) => {
    for (const name of ['Honey', 'Water']) await makeProject(reader, name);
    const arxiv = madeUpArxiv(await makePdf());
    let letGo;
    const downloaded = new Promise((resolve) => (letGo = resolve));
    reader.services.outside = async (url) => {
      if (url.includes('/pdf/')) await downloaded;
      return arxiv(url);
    };
    const page = await (await reader.device({ desktop: true })).visit('library');
    await addNew(page, 'Honey', { link: '2501.10001' });
    await page.getByText('Downloading arXiv PDF').waitFor();
    await addNew(page, 'Water', { file: await pdfFile('Paper two') });
    await page.getByRole('heading', { name: 'Paper two' }).waitFor({ timeout: 30_000 });
    letGo();
    await assertKept(reader, page, { '2501.10001': 'Honey', 'paper-two.pdf': 'Water' });
  });

  browserTest('take a paper that the library has already, without a second copy', async (reader) => {
    for (const name of ['Honey', 'Water']) await makeProject(reader, name);
    reader.services.outside = madeUpArxiv(await makePdf());
    const page = await (await reader.device({ desktop: true })).visit('library');
    await addNew(page, 'Honey', { link: '2501.10001' });
    await opened(page);
    await assertKept(reader, page, { 2501.10001: 'Honey' });
    await addNew(page, 'Water', { link: '2501.10001' });
    await opened(page);
    await assertKept(reader, page, { 2501.10001: 'Honey,Water' });
  });

  browserTest('say so when a new paper could not be put in one, also when its pictures fail too', async (reader) => {
    await makeProject(reader, 'Honey');
    const page = await (await reader.device({ desktop: true })).visit('library');
    reader.services.refuses = (req, pathname) => isPicture(req, pathname) || (req.method === 'PUT' && pathname.startsWith('/api/projects/'));
    await addNew(page, 'Honey', { file: await pdfFile('Paper one') });
    await opened(page);
    const said = page.locator('.notice-error');
    await said.getByText('That change to your project could not be saved').waitFor();
    await said.getByText('some of its pictures are only on this device').waitFor();
    await assertKept(reader, page, { 'paper-one.pdf': '' });
  });
});
