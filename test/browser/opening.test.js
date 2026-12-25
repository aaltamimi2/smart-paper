// Opening the app: who is here is asked until there is an answer, and nobody sees a library before it or after the
// sign-in has run out. A server that can't be reached is no answer, and doesn't look like an empty library.

import assert from 'node:assert/strict';
import { browserTest, browserTests, makePdf, until } from './support/app.js';
import { shortPaper } from './support/paper.js';

const TITLE = 'The only paper';
const CHECK = 'GET /api/auth/check';
const LIBRARY = 'GET /api/papers';
const EXPIRED = 'Session expired. Please sign in again.';
const NOT_OWNER = 'This private Smart Paper instance is restricted to the owner account.';

const refuse = (status, error) => (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error }) });
const noSignal = (route) => route.abort();
/** Cloudflare Access sends a reader without a sign-in to its login page, which is on another site */
const toLogin = (route) => route.fulfill({ status: 302, headers: { location: 'https://login.example.com/' } });
const never = () => new Promise(() => {});

/**
 * A phone whose requests to the app's server are listed, each when it is sent and the check again when it is answered.
 * `answer(route, request)` can answer one in place of the server by returning a promise.
 */
async function phone(reader, answer = () => undefined) {
  const device = await reader.device();
  const asked = [];
  await device.context.route(/\/api\//, async (route) => {
    const request = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    asked.push(request);
    await (answer(route, request) ?? route.fallback());
  });
  device.context.on('response', (response) => {
    if (response.url().endsWith('/api/auth/check')) asked.push('checked');
  });
  return { device, asked };
}

const count = (asked, request) => asked.filter((r) => r === request).length;
/** To tell later whether the page was loaded again */
const markPage = (page) => page.evaluate(() => void (window.isMarked = true));
const isSamePage = (page) => page.evaluate(() => window.isMarked === true);
const paperTile = (page) => page.getByText(TITLE).first();
const signInButton = (page) => page.getByRole('button', { name: 'Sign in', exact: true }).first();

browserTests('Opening the app', () => {
  browserTest('asks once who is here, and for the library only after the answer', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const { device, asked } = await phone(reader);
    const page = await device.visit('library');
    await paperTile(page).waitFor();
    assert.equal(count(asked, CHECK), 1, asked.join(', '));
    assert(asked.indexOf('checked') < asked.indexOf(LIBRARY), asked.join(', '));
  });

  for (const [name, answer] of [
    ['is signed out', refuse(401, EXPIRED)],
    ['is sent to the login page', toLogin],
  ]) {
    browserTest(`a reader who ${name} gets the signed-out page, and the library is not asked for`, async (reader) => {
      await reader.addPaper(shortPaper, { title: TITLE });
      const { device, asked } = await phone(reader, (route, request) => (request === 'GET /api/health' ? undefined : answer(route)));
      const page = await device.visit('library');
      await page.getByText('Sign in to see them on your phone and your computer.').waitFor();
      assert(await signInButton(page).isVisible());
      await page.waitForTimeout(500);
      assert.equal(count(asked, LIBRARY), 0);
      assert.equal(count(asked, CHECK), 1);
    });
  }

  browserTest('a reader who is refused gets the words of the server, also after a tap on Sign in', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const { device, asked } = await phone(reader, (route, request) => (request === 'GET /api/health' ? undefined : refuse(403, NOT_OWNER)(route)));
    const page = await device.visit('library');
    const words = page.getByRole('alert').getByText(NOT_OWNER);
    await words.waitFor();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await markPage(page);
    await signInButton(page).click();
    await words.waitFor();
    assert(await isSamePage(page), 'the page was loaded again');
    assert.equal(count(asked, LIBRARY), 0);
  });

  for (const [name, answer] of [
    ['a server in trouble', refuse(503, 'Trouble')],
    ['no signal', noSignal],
    ['a network that answers with a page of its own', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Welcome to our hotel</p>' })],
    ['a server that never answers', never],
  ]) {
    browserTest(`${name} doesn’t look like an empty library, and the papers come by themselves later`, async (reader) => {
      await reader.addPaper(shortPaper, { title: TITLE });
      let failing = true;
      const { device, asked } = await phone(reader, (route, request) => (failing && request !== 'GET /api/health' ? answer(route) : undefined));
      const page = await device.visit('library');
      await page.getByText('Your library can’t be reached right now.').waitFor({ timeout: 25_000 });
      assert.equal(await page.getByText('Your papers live here').count(), 0);
      assert.equal(await signInButton(page).count(), 0);
      assert.equal(count(asked, LIBRARY), 0);
      await markPage(page);
      failing = false;
      await paperTile(page).waitFor();
      assert(await isSamePage(page), 'the page was loaded again');
      assert.equal(new URL(page.url()).hash, '#/library');
      assert.equal(await page.getByRole('alert').count(), 0);
    });
  }

  browserTest('a computer has no button to sign in while the server can’t be reached', async (reader) => {
    const device = await reader.device({ desktop: true });
    let failing = true;
    await device.context.route('**/api/auth/check', (route) => refuse(failing ? 503 : 401, 'No')(route));
    const page = await device.visit('library');
    await page.getByText('Your library can’t be reached right now.').waitFor();
    assert.equal(await signInButton(page).count(), 0);
    failing = false;
    await signInButton(page).waitFor();
  });

  browserTest('without an answer it asks less and less often, and at once when there may be one', async (reader) => {
    const times = [];
    const { device } = await phone(reader, (route, request) => {
      if (request !== CHECK) return undefined;
      times.push(Date.now());
      return refuse(503, 'Trouble')(route);
    });
    const page = await device.visit('library');
    await until(() => times.length === 3, 'it asks three times');
    const [first, second] = [times[1] - times[0], times[2] - times[1]];
    assert(first > 2000 && second > first * 1.5, `the pauses are ${first} and ${second} ms`);
    // The next one by itself would come after twelve seconds
    for (const [target, type] of [['window', 'online'], ['document', 'visibilitychange']]) {
      const before = times.length;
      await page.evaluate(([on, event]) => globalThis[on].dispatchEvent(new Event(event)), [target, type]);
      await until(() => times.length === before + 1, `it asks at once after ${type}`, 1500);
    }
    await page.getByRole('button', { name: 'Try again' }).click();
    await until(() => times.length === 6, 'it asks at once after a tap', 1500);
  });

  browserTest('a paper opens at its spot once the server answers', async (reader) => {
    const paper = await reader.addPaper();
    let failing = false;
    const { device } = await phone(reader, (route, request) => (failing && request === CHECK ? refuse(503, 'Trouble')(route) : undefined));
    const spot = await (await device.open(paper)).listenFrom(20);
    await reader.waitUntilSaved(paper, spot);
    failing = true;
    const page = await device.visit(`paper/${paper}/read`);
    await page.getByText('Your paper couldn’t be loaded').waitFor();
    failing = false;
    await page.waitForFunction(() => document.querySelector('.is-word')?.closest('[data-segment]')?.dataset.segment === '20');
    assert.equal(new URL(page.url()).hash, `#/paper/${paper}/read`);
    assert.deepEqual(reader.savedSpot(paper).spot.segmentIndex, 20);
  });

  browserTest('a change that only this device has outlives a server in trouble, and is saved after it', async (reader) => {
    const paper = await reader.addPaper(shortPaper, { title: TITLE });
    const page = await (await reader.device()).visit(`paper/${paper}`);
    await page.locator('.shelf-btn').first().waitFor();
    // The page's last request, when it closes, is one that only the server can refuse
    reader.services.refuses = () => true;
    await page.locator('.shelf-btn').first().click();
    await page.locator('.shelf-choice').getByRole('button', { name: 'Read', exact: true }).click();
    await page.getByText('kept on this device').waitFor();
    await page.reload();
    await page.getByText('Your paper couldn’t be loaded').waitFor();
    reader.services.refuses = () => false;
    assert.equal((await reader.api('papers')).papers[0].shelf, undefined);
    await until(async () => (await reader.api('papers')).papers[0].shelf === 'read', 'the shelf is saved');
  });

  browserTest('a tap on Sign in while the server is in trouble says so, and doesn’t load the page again', async (reader) => {
    let answer = refuse(401, EXPIRED);
    const { device } = await phone(reader, (route, request) => (request === CHECK ? answer(route) : undefined));
    const page = await device.visit('library');
    await page.getByText('Your papers live here').waitFor();
    await markPage(page);
    answer = refuse(503, 'Trouble');
    await signInButton(page).click();
    await page.getByText('Your library can’t be reached right now.').waitFor();
    answer = refuse(401, EXPIRED);
    await page.getByText('Your papers live here').waitFor();
    assert(await isSamePage(page), 'the page was loaded again');
    // Now the page is loaded again, so that Cloudflare Access can ask for the sign-in
    await signInButton(page).click();
    await until(async () => !(await isSamePage(page).catch(() => true)), 'the page is loaded again');
  });

  for (const [name, status, message] of [
    ['a sign-in that runs out', 401, EXPIRED],
    ['an account that is refused', 403, NOT_OWNER],
  ]) {
    browserTest(`${name} right after the check is said, not shown as an empty library`, async (reader) => {
      await reader.addPaper(shortPaper, { title: TITLE });
      let checks = 0;
      const { device, asked } = await phone(reader, (route, request) => (request === CHECK && ++checks === 1 ? undefined : refuse(status, message)(route)));
      const page = await device.visit('library');
      await page.getByRole('alert').getByText(message).waitFor();
      assert(await signInButton(page).isVisible());
      await page.getByText('Sign in to see them on your phone and your computer.').waitFor();
      // The first try after a failure comes after three seconds
      const tries = count(asked, LIBRARY);
      await page.waitForTimeout(3500);
      assert.equal(count(asked, LIBRARY), tries, 'it keeps asking for the library');
    });
  }

  browserTest('a login page that comes right after the check is said too', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let checks = 0;
    // The login page is on another site, where a request from the app can't follow
    const { device } = await phone(reader, (route, request) => (request === CHECK && ++checks === 1 ? undefined : noSignal(route)));
    await device.context.route((url) => url.pathname === '/', (route) =>
      route.request().headers()['x-requested-with'] ? route.fulfill({ status: 401 }) : route.fallback()
    );
    const page = await device.visit('library');
    await page.getByText('Your sign-in has run out.').waitFor();
    assert.equal(await page.getByText('Your papers live here').count(), 0);
  });

  browserTest('a library that fails for another reason comes by itself later', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let failing = true;
    const { device } = await phone(reader, (route, request) => (request === LIBRARY && failing ? refuse(500, 'Trouble')(route) : undefined));
    const page = await device.visit('library');
    await page.getByText('Your papers couldn’t be loaded').waitFor();
    failing = false;
    await paperTile(page).waitFor();
    assert.equal(await signInButton(page).count(), 0);
  });

  for (const [name, isLate] of [
    ['the list of papers', (url) => !url.searchParams.has('ids')],
    ['the text of a paper', (url) => url.searchParams.has('ids')],
  ]) {
    browserTest(`${name} that never comes is said, and asked for again`, async (reader) => {
      await reader.addPaper(shortPaper, { title: TITLE });
      const device = await reader.device();
      let isStuck = true;
      let stuck = 0;
      await device.context.route((url) => url.pathname === '/api/papers' && isLate(url), (route) => (isStuck ? (stuck++, never()) : route.fallback()));
      await device.context.clock.install();
      const page = await device.visit('library');
      await until(() => stuck === 1, 'it is asked for');
      await page.clock.runFor(10_000);
      assert.equal(await page.getByText('Your papers couldn’t be loaded').count(), 0, 'it gives up on a slow connection');
      await page.clock.runFor(6000);
      await page.getByText('Your papers couldn’t be loaded').waitFor();
      isStuck = false;
      await page.clock.runFor(4000);
      await paperTile(page).waitFor();
    });
  }

  for (const [who, slowDown] of [
    ['a library that takes 20 seconds before it answers', answerLate],
    ['a device that takes 20 seconds to read the texts it has', readTextsLate],
  ]) {
    browserTest(`${who} is slow, but shows its papers`, async (reader) => {
      await reader.addPaper(shortPaper, { title: TITLE });
      const device = await reader.device();
      await device.context.clock.install();
      await device.context.addInitScript(slowDown);
      const page = await device.visit('library');
      for (let s = 0; s < 150 && (await paperTile(page).count()) === 0; s += 5) {
        await page.clock.runFor(5000);
        await page.waitForTimeout(100);
      }
      await paperTile(page).waitFor({ timeout: 1000 });
    });
  }

  browserTest('a load that fails while a newer one is on its way asks for nothing more', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const device = await reader.device();
    const lists = [];
    await device.context.route((url) => url.pathname === '/api/papers' && !url.searchParams.has('ids'), (route) => void lists.push(route));
    await device.context.clock.install();
    const page = await device.visit('library');
    await until(() => lists.length === 1, 'the list is asked for');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => lists.length === 2, 'it is asked for again when the signal is back');
    const failed = page.waitForEvent('requestfailed');
    await lists[0].abort();
    await failed;
    await page.clock.runFor(5000);
    await page.waitForTimeout(300);
    assert.equal(lists.length, 2, 'it is asked for a third time');
    assert.equal(await page.getByText('Your papers couldn’t be loaded').count(), 0);
    await lists[1].fallback();
    await paperTile(page).waitFor();
  });

  browserTest('a text that arrives slowly is waited for, and one that stops halfway is asked for again', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    const device = await reader.device();
    await device.context.clock.install();
    // Texts come in ten pieces with ten seconds between them. The first one stops after three.
    await device.context.addInitScript(() => {
      const realFetch = window.fetch;
      window.textsAsked = 0;
      window.fetch = async (url, init) => {
        const response = await realFetch(url, init);
        if (!String(url).includes('/api/papers?ids=')) return response;
        const isBroken = ++window.textsAsked === 1;
        const bytes = new Uint8Array(await response.arrayBuffer());
        const size = Math.ceil(bytes.length / 10);
        let at = 0;
        const body = new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () => controller.error(init.signal.reason));
            const send = () => {
              if (init.signal?.aborted || (isBroken && at >= 3 * size)) return;
              if (at >= bytes.length) return controller.close();
              controller.enqueue(bytes.slice(at, (at += size)));
              setTimeout(send, 10_000);
            };
            send();
          },
        });
        return new Response(body);
      };
    });
    const page = await device.visit('library');
    const asked = () => page.evaluate(() => window.textsAsked);
    const pass = async (seconds) => {
      for (let s = 0; s < seconds; s += 5) await page.clock.runFor(5000);
    };
    await until(async () => (await asked()) === 1, 'the text is asked for');
    await pass(30);
    assert.equal(await asked(), 1);
    await pass(15);
    await until(async () => (await asked()) === 2, 'the text is asked for again');
    await pass(90);
    assert.equal(await paperTile(page).count(), 0, 'all of it is there already');
    await pass(20);
    await paperTile(page).waitFor();
    assert.equal(await asked(), 2, 'a slow download is cut off');
  });

  browserTest('a sign-in that runs out later leaves the papers on the screen', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let over = false;
    const { device, asked } = await phone(reader, (route) => (over ? refuse(401, EXPIRED)(route) : undefined));
    const page = await device.visit('library');
    await paperTile(page).waitFor();
    over = true;
    const tries = count(asked, LIBRARY);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => count(asked, LIBRARY) > tries, 'the library is asked for again');
    await page.waitForTimeout(700);
    assert(await paperTile(page).isVisible());
  });

  browserTest('signing out while the library is on its way leaves no papers', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const { device, asked } = await phone(reader, (route, request) => (request === LIBRARY ? held.then(() => route.fallback()) : undefined));
    // The page stays, so what a late answer does to it shows
    await device.context.route('**/cdn-cgi/access/logout', (route) => route.fulfill({ status: 204 }));
    const page = await device.visit('library');
    await until(() => asked.includes(LIBRARY), 'the library is asked for');
    await page.getByRole('button', { name: 'Settings' }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInButton(page).waitFor();
    release();
    await page.evaluate(() => (location.hash = '#/library'));
    await page.getByText('Your papers live here').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByText(TITLE).count(), 0);
  });

  browserTest('adding a paper still checks the sign-in first', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let over = false;
    const { device, asked } = await phone(reader, (route, request) => (over && request === CHECK ? refuse(401, EXPIRED)(route) : undefined));
    const page = await device.visit('library');
    await paperTile(page).waitFor();
    over = true;
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.setInputFiles('#paper-file-input', { name: 'tiny.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
    await page.getByRole('alert').getByText(EXPIRED).waitFor();
    assert.equal(count(asked, 'POST /api/papers'), 0);
  });

  browserTest('adding a paper while the server is in trouble says so and leaves the papers on the screen', async (reader) => {
    await reader.addPaper(shortPaper, { title: TITLE });
    let failing = false;
    const { device } = await phone(reader, (route, request) => (failing && request === CHECK ? refuse(503, 'Trouble')(route) : undefined));
    const page = await device.visit('library');
    await paperTile(page).waitFor();
    failing = true;
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.setInputFiles('#paper-file-input', { name: 'tiny.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
    await page.locator('.notice-error').getByText('Your library isn’t answering. Try again in a moment.').waitFor();
    assert(await paperTile(page).isVisible());
  });

  for (const scope of ['library', 'paper']) {
    browserTest(`a preview link to a ${scope} opens without a sign-in`, async (reader) => {
      const paperId = await reader.addPaper(shortPaper, { title: TITLE });
      const { link } = await reader.api('preview-links', { method: 'POST', body: scope === 'paper' ? { scope, paperId } : { scope } });
      const { device, asked } = await phone(reader, (route, request) => (request === 'GET /api/health' ? undefined : refuse(401, EXPIRED)(route)));
      const page = await device.context.newPage();
      await page.goto(link.url);
      await page.getByText('Read-only preview').waitFor();
      if (scope === 'library') await page.evaluate(() => (location.hash = '#/library'));
      await paperTile(page).waitFor();
      assert.equal(count(asked, LIBRARY), 0);
    });
  }
});

/** In the page: the library is silent for 20 seconds before each answer */
function answerLate() {
  const realFetch = window.fetch;
  window.fetch = async (url, init) => {
    if (/\/api\/papers($|\?ids=)/.test(String(url))) {
      await new Promise((resolve, reject) => {
        setTimeout(resolve, 20_000);
        init.signal?.addEventListener('abort', () => reject(init.signal.reason));
      });
    }
    return realFetch(url, init);
  };
}

/** In the page: the texts kept on the device are read or written 20 seconds after they are asked for */
function readTextsLate() {
  const { prototype } = IDBTransaction;
  const done = Object.getOwnPropertyDescriptor(prototype, 'oncomplete');
  Object.defineProperty(prototype, 'oncomplete', {
    ...done,
    set(fn) {
      done.set.call(this, this.objectStoreNames.contains('texts') ? (e) => setTimeout(() => fn(e), 20_000) : fn);
    },
  });
}
