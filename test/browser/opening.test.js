// Opening the app: who is here is asked once, and nobody sees a library before the answer or after the sign-in has run out.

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
    ['is refused', refuse(403, NOT_OWNER)],
    ['is signed out', refuse(401, EXPIRED)],
    ['meets a server in trouble', refuse(503, 'Trouble')],
    ['has no signal', noSignal],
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
