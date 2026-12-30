// The pages around a paper: Home, the library, a paper's own page, projects, and what they say when something goes wrong.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { madeUpArxiv } from './support/archive.js';
import { longPaper, shortPaper } from './support/paper.js';
import { isInSight } from './support/screen.js';

const SIDEWAYS = { viewport: { width: 750, height: 340 } };
/** An iPhone whose page also has the space beside the camera */
const SIDEWAYS_WIDE = { viewport: { width: 844, height: 390 } };

const boxOf = (page, selector) => page.locator(selector).first().boundingBox();

async function addFromLibraryPage(page, link) {
  await page.getByRole('button', { name: /^add/i }).first().click();
  await page.fill('#arxiv-url-input', link);
  await page.getByRole('button', { name: 'Add from this link' }).click();
}

browserTests('The pages', () => {
  browserTest('the kept texts of the papers are unpacked one at a time', async (reader) => {
    for (let i = 0; i < 6; i++) await reader.addPaper();
    const device = await reader.device();
    await device.context.addInitScript(() => {
      /** How many values were taken in each event */
      window.testUnpacked = new Map();
      const { get } = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result');
      Object.defineProperty(IDBRequest.prototype, 'result', {
        get() {
          const value = get.call(this);
          if (value?.segments) window.testUnpacked.set(window.event, (window.testUnpacked.get(window.event) ?? 0) + 1);
          return value;
        },
      });
    });
    const page = await device.visit('library');
    await page.waitForSelector('.paper-tile');
    await page.waitForTimeout(800);
    await page.reload();
    await page.waitForSelector('.paper-tile');
    assert.deepEqual(await page.evaluate(() => [...window.testUnpacked.values()]), [1, 1, 1, 1, 1, 1]);
  });

  browserTest('a paper that is in the library already opens, instead of a second copy', async (reader) => {
    const id = await reader.addPaper(shortPaper, { sourceType: 'arxiv', sourceRef: '2501.10000v2' });
    reader.services.outside = madeUpArxiv(await makePdf());
    const page = await (await reader.device()).visit('library');
    await page.waitForSelector('.paper-tile');
    await addFromLibraryPage(page, 'https://arxiv.org/abs/2501.10000');
    await page.waitForFunction((id) => location.hash === `#/paper/${id}`, id);
    assert.equal((await reader.api('papers')).papers.length, 1);
  });

  for (const desktop of [false, true]) {
    browserTest(`what went wrong while adding is in sight, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const pdf = await makePdf();
      const arxiv = madeUpArxiv(pdf);
      reader.services.outside = (url) => (/\/pdf\//.test(url) ? new Response('', { status: 404 }) : arxiv(url));
      const page = await (await reader.device({ desktop })).visit();
      await page.waitForSelector('.article h3');
      await page.evaluate(() => window.scrollTo(0, 900));
      await addFromLibraryPage(page, '2501.99999');
      await page.waitForSelector('.notice-error');
      assert.equal(await page.locator('.notice-error').innerText(), 'arXiv has no paper with this number.');
      assert(await isInSight(page.locator('.notice-error button').first()), 'after adding');
      await page.evaluate(() => window.scrollTo(0, 900));
      assert(await isInSight(page.locator('.notice-error button').first()), 'after scrolling on');
      await page.locator('.notice-error button').click();

      await page.getByRole('button', { name: /^add/i }).first().click();
      await page.setInputFiles('#paper-file-input', { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
      await page.waitForSelector('.notice-error');
      assert.equal(await page.locator('.notice-error').innerText(), 'This file isn’t a PDF that can be opened.');
    });
  }

  browserTest('an article on Home that can be read here opens here, and its own page is a tap away', async (reader) => {
    const arxiv = madeUpArxiv(await makePdf());
    let isDown = true;
    reader.services.outside = (url) => (isDown && /\/pdf\//.test(url) ? new Response('', { status: 500 }) : arxiv(url));
    const device = await reader.device();
    const article = (more) => ({ title: 'Lipids in a box', authors: 'A. Author', abstract: '', publishedOn: '2026-12-20', ...more });
    const papers = [
      article({ source: 'arxiv', ref: '2501.10003', venue: 'arXiv' }),
      article({ source: 'doi', ref: '10.1021/jacs.1', doi: '10.1021/jacs.1', venue: 'JACS', title: 'Behind a wall' }),
    ];
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
    const page = await device.visit();
    const card = page.locator('.article', { hasText: 'Lipids in a box' });
    assert.equal(await card.getByRole('link', { name: 'Open at arXiv' }).getAttribute('href'), 'https://arxiv.org/abs/2501.10003');
    await card.locator('h3 a').tap();
    const sheet = page.locator('dialog[open]');
    await sheet.getByText('This paper could not be opened').waitFor({ timeout: 60_000 });
    isDown = false;
    await sheet.getByRole('button', { name: 'Try again' }).tap();
    await page.waitForFunction(() => /^#\/paper\/[^/]+$/.test(location.hash), null, { timeout: 60_000 });
    assert.equal(await sheet.count(), 0, 'the sheet lies over the paper');
    await page.getByRole('button', { name: /^listen/i }).first().waitFor();
    await page.goBack();

    const wall = page.locator('.article', { hasText: 'Behind a wall' });
    // The journal's own page stays closed
    await page.evaluate(() => document.addEventListener('click', (e) => e.preventDefault()));
    await wall.locator('h3 a').tap();
    await wall.getByText('save its PDF').waitFor();
    assert.equal((await reader.api('papers')).papers.length, 1);
  });

  browserTest('pictures of equations keep their shape, and a very wide one slides sideways', async (reader) => {
    const sizes = { long: [1165, 162], short: [420, 100] };
    const paper = await reader.addPaper((id) => {
      const made = longPaper(id);
      const equation = (assetKey) => ({ type: 'equation', equationLabel: '(19)', latex: undefined, displayText: 'Equation (19)', spokenText: 'Equation 19 is shown on screen.', assetKey });
      return { ...made, segments: made.segments.map((s, i) => (i === 1 ? { ...s, ...equation('long') } : i === 2 ? { ...s, ...equation('short') } : s)) };
    });
    const device = await reader.device();
    const start = await device.visit('library');
    for (const [key, [width, height]] of Object.entries(sizes)) {
      await start.evaluate(async ({ url, width, height }) => {
        const body = await new Promise((done) => Object.assign(document.createElement('canvas'), { width, height }).toBlob(done));
        await fetch(url, { method: 'PUT', headers: { 'X-Asset-Width': width, 'X-Asset-Height': height }, body });
      }, { url: `/api/papers/${paper}/assets/${key}`, width, height });
    }
    const { page } = await device.open(paper);
    const pictures = page.locator('.rd-math img');
    await until(async () => (await pictures.count()) === 2 && (await pictures.evaluateAll((all) => all.every((img) => img.naturalWidth > 0))), 'both pictures are shown');
    for (const [i, [width, height]] of Object.values(sizes).entries()) {
      const box = await pictures.nth(i).boundingBox();
      assert(Math.abs(box.width / box.height - width / height) < 0.1, `it is ${box.width} by ${box.height}`);
    }
    const [long, short] = await page.locator('.rd-drawn').evaluateAll((all) => all.map((el) => ({ seen: el.clientWidth, all: el.scrollWidth })));
    assert(long.all > 480 && long.seen < 400, 'the long one keeps letters that can be read');
    assert.equal(short.all, short.seen, 'the short one fits');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width, 'and the page itself stays put');
  });

  browserTest('an article with a figure stays in its column, however long its authors’ names are', async (reader) => {
    const wide = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="300"><rect width="2400" height="300" fill="red"/></svg>`;
    const papers = [1, 2, 3, 4].map((n) => ({
      ref: `2502.0000${n}`, source: 'arxiv', title: `Wide figures, part ${n}`, authors: 'Alexandra Longsurname, Benedicta Longersurname, Christopher Longestsurname, D. Author', abstract: 'We draw wide figures.',
      venue: 'arXiv', published: new Date().toISOString(), field: 'physics', citations: 0,
    }));
    // Three columns, with the figure above the text
    const device = await reader.device({ desktop: true, context: { viewport: { width: 1440, height: 900 } } });
    // The server's own list depends on what the tests before this one asked it for
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
    await device.context.route('**/api/feed/figure', (route) => route.fulfill({ json: { figure: 'https://arxiv.org/html/x1.svg' } }));
    await device.context.route('https://arxiv.org/html/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: wide }));
    const page = await device.visit();
    await page.waitForFunction(() => [...document.querySelectorAll('.article-figure img')].some((img) => img.naturalWidth === 2400));
    const over = await page.locator('.articles > li').evaluateAll((list) =>
      list.filter((li) => li.firstElementChild.getBoundingClientRect().right > li.getBoundingClientRect().right + 1).length
    );
    assert.equal(over, 0);
  });

  /** Home with articles of arXiv. `answers` has the figure that the server finds for each, and `asked` which were looked up. */
  async function homeWithFigures(reader, answers, isGone = () => false) {
    const papers = Object.keys(answers).map((ref) => ({
      ref, source: 'arxiv', title: `Paper ${ref}`, authors: 'A. Author', abstract: 'We draw figures.', venue: 'arXiv', publishedOn: '2026-12-20',
    }));
    const device = await reader.device({ desktop: true });
    const asked = [];
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
    await device.context.route('**/api/feed/figure', (route) => {
      const { ref } = route.request().postDataJSON();
      asked.push(ref);
      return route.fulfill({ json: { figure: answers[ref] } });
    });
    await device.context.route('https://arxiv.org/html/**', (route) =>
      isGone(route.request().url())
        ? route.fulfill({ status: 404 })
        : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>' })
    );
    const shown = (page) =>
      page.locator('.article-figure img').evaluateAll((all) => all.filter((img) => img.naturalWidth === 600).map((img) => new URL(img.src).pathname).sort());
    return { device, asked, shown };
  }

  browserTest('figures on Home show again on the next visit without being looked up, until the sign-out', async (reader) => {
    const found = { '2612.00001': 'https://arxiv.org/html/2612.00001v1/x1.png', '2612.00002': 'https://arxiv.org/html/2612.00002v1/x1.png' };
    const { device, asked, shown } = await homeWithFigures(reader, { ...found, '2612.00003': null });
    const everyone = [...Object.keys(found), '2612.00003'];
    const first = await device.visit();
    await until(async () => (await shown(first)).length === 2 && asked.length === 3, 'the figures are found');
    assert.deepEqual(asked.splice(0).sort(), everyone);

    const second = await device.visit();
    await until(async () => (await shown(second)).length === 2 && asked.length > 0, 'the figures show again');
    await second.waitForTimeout(500);
    // No figure can also mean that arXiv didn't answer
    assert.deepEqual(asked.splice(0), ['2612.00003'], 'only the one without a figure is looked up');

    await first.close();
    await second.getByRole('button', { name: 'Settings' }).first().click();
    await second.getByRole('button', { name: 'Sign out' }).click();
    await second.waitForURL('**/cdn-cgi/access/logout*');
    await until(() => asked.length === 3, 'they are looked up again');
    assert.deepEqual(asked.sort(), everyone);
  });

  browserTest('a kept figure that is gone is looked up once more, and another one takes its place', async (reader) => {
    const at = (name) => `https://arxiv.org/html/${name}`;
    const answers = { '2612.00001': at('2612.00001v1/x1.png'), '2612.00002': at('2612.00002v1/x1.png') };
    const gone = new Set();
    const { device, asked, shown } = await homeWithFigures(reader, answers, (url) => gone.has(url));
    const first = await device.visit();
    await until(async () => (await shown(first)).length === 2, 'the figures are found');
    await first.close();

    // The first paper has another figure now, and for the second one the server still says the same
    for (const url of Object.values(answers)) gone.add(url);
    answers['2612.00001'] = at('2612.00001v2/x1.png');
    for (const again of [['2612.00001', '2612.00002'], ['2612.00002']]) {
      asked.length = 0;
      const page = await device.visit();
      await until(async () => (await shown(page)).length === 1 && asked.length === again.length, 'the new figure shows');
      await page.waitForTimeout(800);
      assert.deepEqual(asked.sort(), again, 'each is looked up once');
      assert.deepEqual(await shown(page), ['/html/2612.00001v2/x1.png']);
      assert.equal(await page.locator('.article-figure').count(), 1, 'no empty frame is left');
      await page.close();
    }
  });

  browserTest('Home reads a paper’s text to choose articles once, and not again on the next visit', async (reader) => {
    const add = (title) => reader.addPaper(shortPaper, { title, abstract: `${title}.` });
    await add('Lipids in a box');
    await add('Honey in the cold');
    const device = await reader.device();
    const papers = ['Lipids', 'Honey', 'Vesicles'].map((name, n) => ({
      ref: `2612.0000${n}`, source: 'arxiv', title: `${name} in cold water`, authors: 'A. Author', abstract: `${name} settle slowly.`, venue: 'arXiv', publishedOn: '2026-12-20',
    }));
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
    // Every text that is compared goes through this first
    await device.context.addInitScript(() => {
      const { normalize } = String.prototype;
      window.seen = { texts: 0, article: 0 };
      String.prototype.normalize = function (form) {
        if (/^Passage 1 of .*Passage 3 of/.test(this)) window.seen.texts += 1;
        if (this.startsWith('Lipids settle')) window.seen.article += 1;
        return normalize.call(this, form);
      };
    });
    const page = await device.visit();
    const articles = page.locator('.article:not(.skeleton)');
    await articles.first().waitFor();
    const readOnReturn = async () => {
      await page.evaluate(() => {
        window.seen = { texts: 0, article: 0 };
        location.hash = '#/';
      });
      await articles.first().waitFor();
      await page.waitForTimeout(500);
      return page.evaluate(() => window.seen);
    };
    const toLibrary = () => page.evaluate(() => (location.hash = '#/library'));
    await toLibrary();
    await page.getByText('Honey in the cold').first().waitFor();
    assert.deepEqual(await readOnReturn(), { texts: 0, article: 1 }, 'the articles are put in order once, from what is known');

    await toLibrary();
    await add('Vesicles in a box');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText('Vesicles in a box').first().waitFor();
    assert.equal((await readOnReturn()).texts, 2, 'only the new paper, for what to search for and for what to compare');
    assert.equal(await articles.count(), 3);
  });

  browserTest('Home opens with new articles on the subjects of the library, also when they can’t be asked for', async (reader) => {
    await reader.addPaper(shortPaper, { title: 'Lipid membranes under stress', abstract: 'Lipid membranes bend under stress.', shelf: 'reading' });
    const device = await reader.device();
    const made = (title, more) => ({ title, authors: 'A. Author', abstract: `${title}, measured with care.`, publishedOn: new Date().toISOString().slice(0, 10), ...more });
    const hot = Array.from({ length: 12 }, (_, n) => made(`Galaxy ${'abcdefghijkl'[n]}x`, { ref: `10.1038/${n}`, source: 'doi', venue: 'Nature' }));
    const found = [made('How lipid membranes tear', { ref: '10.1021/tear', source: 'doi', venue: 'Langmuir' })];
    const asked = [];
    let answer;
    const answered = new Promise((resolve) => (answer = resolve));
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers: hot, complete: true } }));
    await device.context.route('**/api/suggestions', async (route) => {
      asked.push(route.request().postDataJSON().groups);
      await answered;
      await route.fulfill({ json: { papers: found, complete: true } }).catch(() => {});
    });
    const first = (page) => page.locator('.article:not(.skeleton) h3').first();

    // The slower search changes nothing for a reader who has scrolled into the list
    const early = await device.visit();
    await first(early).waitFor();
    await until(() => asked.length > 0, 'the subjects are searched for');
    assert(asked[0][0].includes('lipid membranes'), JSON.stringify(asked[0]));
    await early.evaluate(() => window.scrollTo(0, 900));
    answer();
    await early.waitForFunction(() => Object.values(localStorage).some((kept) => kept.includes('10.1021/tear')));
    await early.waitForTimeout(300);
    assert.equal(await early.getByText('How lipid membranes tear').count(), 0);

    await device.context.route('**/api/suggestions', (route) => route.abort());
    const later = await device.visit();
    await until(async () => (await first(later).innerText()) === 'How lipid membranes tear', 'it comes first on the next visit');
    assert.equal(asked.length, 1);
    await later.getByText('Because you’re reading Lipid membranes under stress').waitFor();
  });

  browserTest('opening an abstract on Home moves only the articles under it', async (reader) => {
    const papers = Array.from({ length: 9 }, (_, n) => ({
      ref: `10.1000/made-up-${n}`, source: 'doi', title: `Made-up article ${n}`, authors: 'Jane Doe', venue: 'Nature', published: new Date().toISOString(), field: 'chemistry', citations: 0,
      abstract: 'One more sentence about lipid membranes. '.repeat(n % 3 === 0 ? 40 : 6),
    }));
    const device = await reader.device({ desktop: true, context: { viewport: { width: 1440, height: 2400 } } });
    await device.context.route('**/api/feed/hot', (route) => route.fulfill({ json: { papers, complete: true } }));
    const page = await device.visit();
    await page.locator('.articles .article:not(.skeleton)').first().waitFor();
    const places = () =>
      page.locator('.articles > li').evaluateAll((list) =>
        list.map((li) => {
          const { x, y, height } = li.firstElementChild.getBoundingClientRect();
          return { x, y: y + window.scrollY, bottom: y + window.scrollY + height };
        })
      );
    const before = await places();
    await page.locator('.article-abstract').first().click();
    await until(async () => (await places())[0].bottom > before[0].bottom + 100, 'the abstract opens');
    // The articles under it make room a moment later
    const isAnyCovered = (list) => list.some((p) => list.some((q) => q !== p && q.x === p.x && q.y >= p.y && q.y < p.bottom + 10));
    await until(async () => !isAnyCovered(await places()), 'no article covers another');
    const after = await places();
    assert.deepEqual(after.map((p) => p.x), before.map((p) => p.x));
    after.forEach((p, i) => p.x !== after[0].x && assert.equal(p.y, before[i].y));
  });

  browserTest('the link to a paper shows next to its button', async (reader) => {
    const id = await reader.addPaper();
    const page = await (await reader.device({ context: { permissions: ['clipboard-write', 'clipboard-read'] } })).visit(`paper/${id}`);
    await page.waitForSelector('.paper-hero');
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.locator('#share-paper-preview-btn').click();
    await page.getByText('Link copied').waitFor();
    assert(await isInSight(page.locator('.preview-share-note input').first()));
    const link = await page.getByLabel('Link to this paper').inputValue();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    assert.equal(await page.locator('.preview-share-note').count(), 0);
  });

  browserTest('nothing lies under the buttons of a paper’s page', async (reader) => {
    const id = await reader.addPaper();
    const page = await (await reader.device({ context: SIDEWAYS })).visit(`paper/${id}`);
    await page.waitForSelector('.paper-hero');
    const title = await boxOf(page, '.paper-hero h1');
    assert(title.y + title.height < 340, 'the title is on the first screen');
    for (let y = 60; y < 700; y += 80) {
      await page.evaluate((y) => window.scrollTo(0, y), y);
      const between = await page.evaluate(() => {
        const bar = document.querySelector('.float-bar');
        const { left, right, top, bottom } = bar.getBoundingClientRect();
        return bar.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) && getComputedStyle(bar).backgroundColor;
      });
      assert.equal(between, 'rgb(255, 255, 255)', `scrolled to ${y}`);
    }
  });

  browserTest('the player is a bar at the foot of a computer’s window, and a page ends above it', async (reader) => {
    const [id, other] = [await reader.addPaper(), await reader.addPaper()];
    const screen = await (await reader.device({ desktop: true })).open(id);
    await screen.play();
    const { page } = screen;
    for (const [route, last] of [['library', '.paper-tile'], [`paper/${other}`, '.paper-columns > *']]) {
      await page.evaluate((to) => (location.hash = `#/${to}`), route);
      const player = await page.waitForSelector('.mini-player').then((el) => el.boundingBox());
      const { width, height } = page.viewportSize();
      assert.deepEqual([player.x, player.width, player.y + player.height], [0, width, height], `the player on ${route}`);
      assert(player.height <= 70, `it is ${player.height} high`);
      await page.locator(last).last().waitFor();
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(300);
      const end = await page.locator(last).evaluateAll((all) => Math.max(...all.map((el) => el.getBoundingClientRect().bottom)));
      assert(end <= player.y, `the end of ${route} is ${end - player.y} pixels under the player`);
    }
  });

  for (const [name, context] of [['', SIDEWAYS], [' with room for the camera', SIDEWAYS_WIDE]]) {
    browserTest(`the player leaves most of a sideways phone free${name}`, async (reader) => {
      const id = await reader.addPaper();
      const screen = await (await reader.device({ context })).open(id);
      await screen.play();
      const { page } = screen;
      await page.evaluate(() => (location.hash = '#/library'));
      await page.waitForSelector('.mini-player');
      await page.waitForTimeout(400);
      const player = await boxOf(page, '.mini-player');
      assert(player.y > context.viewport.height - 80, 'the player is at the bottom');
      const tabs = await page.locator('.tabbar').boundingBox();
      // A wider phone has them at the top
      assert.equal(Boolean(tabs), context.viewport.width <= 760);
      if (tabs) {
        assert(tabs.y > context.viewport.height - 80, 'the tabs are at the bottom');
        assert(tabs.x + tabs.width <= player.x, 'they are side by side');
      }
    });
  }

  browserTest('the end of a paper fits on a sideways phone', async (reader) => {
    const id = await reader.addPaper(shortPaper);
    // Late in December, a finished paper can already count toward next year
    const year = new Date().getFullYear();
    for (const y of [year, year + 1]) await reader.api(`reading-goals/${y}`, { method: 'PUT', body: { target: 12 } });
    const screen = await (await reader.device({ context: SIDEWAYS, settings: { playbackRate: 10 } })).open(id);
    await screen.play();
    await screen.page.waitForSelector('.finish', { timeout: 60_000 });
    await screen.page.waitForTimeout(400);
    assert(await isInSight(screen.page.locator('.finish .btn-primary').first()), 'Done');
    assert(await isInSight(screen.page.locator('.finish .text-btn').first()), 'I haven’t finished it yet');
  });

  browserTest('a table in an answer is a table', async (reader) => {
    const id = await reader.addPaper();
    reader.services.answers = 'The costs:\n\n| Layer | Cost |\n|---|---|\n| Attention | `n2` |\n| Recurrent | n |';
    const project = `${reader.id}-costs`;
    await reader.api('projects', { method: 'POST', body: { id: project, name: 'Costs' } });
    await reader.api(`projects/${project}/papers/${id}`, { method: 'PUT' });
    const page = await (await reader.device()).visit(`library/project/${project}`);
    await page.locator('.project-tabs .tab-ask').click();
    await page.locator('.ask-prompt').first().click();
    await page.waitForSelector('.answer table');
    assert.deepEqual(await page.locator('.answer td').allTextContents(), ['Attention', 'n2', 'Recurrent', 'n']);
    assert.equal(await page.locator('.answer code').textContent(), 'n2');
  });

  browserTest('the papers of the library start on a phone’s first screen, and their lines fit it', async (reader) => {
    for (let i = 0; i < 3; i++) await reader.addPaper(longPaper, { tags: ['polymers', 'lipids', 'machine learning', 'force fields'], authors: 'Bartholomew Longfellow-Smithson, Alexandrina Featherstonehaugh, C. Three, D. Four' });
    const page = await (await reader.device({ viewport: { width: 320, height: 640 } })).visit('library');
    await page.setViewportSize({ width: 390, height: 760 });
    const card = await boxOf(page, '.paper-grid > *');
    assert(card.y < 760 - 90, `the first paper starts at ${card.y}`);
    await page.setViewportSize({ width: 320, height: 640 });
    const more = page.getByText('+2', { exact: true }).first();
    for (const [what, box] of [['the order', await boxOf(page, '.sort-row .btn')], ['the number of further authors', await more.boundingBox()]]) {
      assert(box.width > 10 && box.x + box.width <= 320 - 12, `${what} ends at ${box.x + box.width}`);
    }
  });

  browserTest('a search of the library that finds nothing goes on to new articles', async (reader) => {
    await reader.addPaper();
    const page = await (await reader.device()).visit('library');
    await page.getByRole('textbox', { name: /search/i }).or(page.getByRole('searchbox')).first().fill('zzqa wabble');
    await page.getByRole('button', { name: 'Find new articles on “zzqa wabble”' }).click();
    await page.getByRole('heading', { name: 'New articles on “zzqa wabble”' }).waitFor();
  });

  browserTest('Home leaves the open paper to the small player', async (reader) => {
    const id = await reader.addPaper(longPaper, { title: 'Honey flows', shelf: 'reading' });
    await reader.addPaper(longPaper, { title: 'Lipids mix', shelf: 'reading' });
    const { page } = await (await reader.device()).open(id);
    await page.evaluate(() => (location.hash = '#/'));
    await page.locator('.mini-player', { hasText: 'Honey flows' }).waitFor();
    const rail = page.locator('.rail');
    await rail.getByText('Lipids mix').waitFor();
    assert.equal(await rail.getByText('Honey flows').count(), 0);
  });

  browserTest('the page of a deleted project leads to the others', async (reader) => {
    const page = await (await reader.device()).visit('library/project/gone');
    await page.getByRole('button', { name: 'See all projects' }).click();
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
  });

  browserTest('a topic that nothing matches says so while the slow archives are still answering', async (reader) => {
    let answer;
    const slow = new Promise((resolve) => (answer = resolve));
    reader.services.outside = (url) => (url.startsWith('https://api.crossref.org/') ? slow.then(() => Response.json({})) : undefined);
    const page = await (await reader.device()).visit();
    await page.getByRole('button', { name: 'Following', exact: true }).click();
    await page.fill('.topic-form input', 'zzqx wibble');
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await page.getByText('Still searching').waitFor();
    // Longer than the page once waited before it said that there was nothing
    await page.waitForTimeout(6000);
    assert.equal(await page.getByText('Nothing new here').count(), 0);
    answer();
    // Searches of arXiv take turns, three seconds apart
    await page.getByText('Nothing new here').waitFor({ timeout: 60_000 });
    await until(async () => (await page.getByText('Still searching').count()) === 0, 'the first message goes');
  });

  browserTest('a topic that nothing matches names the archive that did not answer, which can be asked again', async (reader) => {
    reader.services.outside = (url) => (url.startsWith('https://api.crossref.org/') ? new Response('', { status: 404 }) : undefined);
    const page = await (await reader.device()).visit();
    await page.getByRole('button', { name: 'Following', exact: true }).click();
    await page.fill('.topic-form input', 'zzqy wobble');
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await page.getByText('Nothing found so far, but ChemRxiv did not answer.').waitFor({ timeout: 60_000 });
    assert.equal(await page.getByText('Nothing new here').count(), 0);
    const again = page.waitForRequest((request) => request.url().endsWith('/api/feed/topic'));
    await page.getByRole('button', { name: 'Try again' }).click();
    assert.equal((await again).postDataJSON().wait, true);
  });

  browserTest('a paper whose screen is still on its way shows its title', async (reader) => {
    const paper = await reader.addPaper(longPaper, { title: 'A paper on a slow line' });
    const device = await reader.device();
    let arrive;
    const slow = new Promise((resolve) => (arrive = resolve));
    await device.context.route(/assets\/ReadingScreen-/, async (route) => {
      await slow;
      await route.continue();
    });
    const page = await device.visit();
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await page.locator('.part-loading').getByText('A paper on a slow line').waitFor();
    arrive();
    await page.locator('.rd-page').waitFor();
  });

  browserTest('a search on Home that the library can\'t answer goes on to new articles', async (reader) => {
    await reader.addPaper(shortPaper);
    reader.services.outside = madeUpArxiv(await makePdf());
    const page = await (await reader.device()).visit();
    await page.waitForSelector('.feed');
    // The field is folded away on a phone, and typing can begin as soon as it opens
    await page.getByRole('button', { name: /^Search or paste/ }).click();
    await page.keyboard.type('lipid membranes');
    await page.getByText('No papers in your library match').waitFor();
    await page.getByRole('button', { name: /^Follow this topic/ }).click();
    await until(async () => (await reader.api('topics')).topics?.includes('lipid membranes'), 'the topic is followed');
    await page.getByRole('button', { name: /^Find new articles/ }).click();
    await page.locator('.topic-search .article:not(.skeleton)').first().waitFor({ timeout: 60_000 });
    // Other words are another search
    await page.fill('.search-field input', 'lipid');
    await until(async () => (await page.locator('.topic-search .article').count()) === 0, 'the articles go');
    await page.locator('.search-field input').press('Enter');
    await page.getByRole('heading', { name: 'New articles on “lipid”' }).waitFor();
  });

  for (const desktop of [false, true]) {
    browserTest(`a large library opens with its first papers, and going back leads to the same ones, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      for (let i = 0; i < 70; i++) await reader.addPaper(shortPaper, { title: `Paper ${i}`, createdAt: 1000 - i });
      const page = await (await reader.device({ desktop })).visit('challenge');
      // Towards the end of a year there is a heading for the challenge of the next one too
      await page.getByRole('heading', { name: 'Reading challenge', exact: true }).waitFor();
      await page.waitForFunction(() => !document.querySelector('.skeleton'));
      const first = await page.evaluate(async () => {
        [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === 'Library').click();
        while (!document.querySelector('.paper-tile')) await new Promise((resolve) => setTimeout(resolve));
        return document.querySelectorAll('.paper-tile').length;
      });
      assert(first < 40, `${first} papers were drawn at once`);
      await until(async () => (await page.locator('.paper-tile').count()) === 70, 'the others follow');
      const last = page.locator('.paper-tile').nth(69);
      assert.equal(await last.locator('.track-bar').count(), 0, 'the last one is not drawn in full');
      await last.scrollIntoViewIfNeeded();
      await until(async () => (await last.locator('.track-bar').count()) > 0, 'its track is drawn when it is near');

      await page.locator('.paper-tile').nth(25).evaluate((card) => window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 200));
      await page.waitForTimeout(300);
      const seen = () => page.evaluate(() => [Math.round(window.scrollY), document.elementFromPoint(120, 330).closest('.paper-tile')?.querySelector('h3').textContent]);
      const before = await seen();
      assert.match(before[1], /Paper \d+/);
      await page.locator('.paper-tile').nth(25).locator('.cover-link').click();
      await page.waitForFunction(() => location.hash.startsWith('#/paper/'));
      await page.goBack();
      await page.waitForSelector('.paper-tile');
      await page.waitForTimeout(500);
      assert.deepEqual(await seen(), before);

      // Further down now, and away and back by the browser's own buttons
      await page.locator('.paper-tile').nth(64).evaluate((card) => window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 200));
      await page.waitForTimeout(300);
      const further = await seen();
      await page.goBack();
      await page.getByRole('heading', { name: 'Reading challenge', exact: true }).waitFor();
      await page.goForward();
      await page.waitForSelector('.paper-tile');
      await page.waitForTimeout(500);
      assert.deepEqual(await seen(), further);
    });
  }

  browserTest('a paper’s page on a phone shows Listen without scrolling, and a way into a project', async (reader) => {
    const paper = await reader.addPaper(longPaper, { title: 'A title long enough to take two or three lines on a phone, as titles do' });
    const page = await (await reader.device()).visit(`paper/${paper}`);
    const listen = page.getByRole('button', { name: /^listen/i }).first();
    const { y, height } = await listen.boundingBox();
    assert(y + height < page.viewportSize().height - 80, `Listen is at ${y}`);
    for (const name of ['Read', 'Watch']) {
      const beside = await page.getByRole('button', { name, exact: true }).boundingBox();
      assert.equal(beside.y, y, `${name} is beside Listen`);
    }
    assert.equal(await page.getByRole('button', { name: 'Delete paper' }).count(), 0, 'deleting is a step away');
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Delete paper' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button', { name: 'Delete paper' }).count(), 0);
    await page.getByRole('button', { name: 'Add to project' }).click();
    await page.locator('dialog[open]').waitFor();
  });
});
