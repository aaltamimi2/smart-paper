// The explainer film in the Watch view: how it is made, that it and the text each keep their own place, and what a
// reader can do meanwhile.

import assert from 'node:assert/strict';
import { browserTest, browserTests, until } from './support/app.js';
import { FILM, filmWord, LAST_BEAT, LOOKED_UP, placeInFilm, source } from './support/film.js';
import { longPaper, shortPaper } from './support/paper.js';
import { Screen, wordNumber } from './support/screen.js';

const SIDEWAYS = { width: 750, height: 340 };
/** Long enough for anything the app sends when it is left */
const SETTLE_MS = 1800;
const ANSWERED_MS = 25_000;

/** An open paper whose Watch view is its film */
class FilmScreen extends Screen {
  async ready() {
    await this.page.waitForSelector('.rd-run, .fv');
    await this.wait(600);
  }

  get stage() {
    return this.page.locator('.fv-stage');
  }
  card(text) {
    return this.page.locator('.fv-card', { hasText: text });
  }

  /** The buttons fade out while the film plays, and may do so just before the tap */
  async tap(button) {
    for (let tries = 0; ; tries++) {
      await this.page.mouse.move(300, 90 + (tries % 2) * 8);
      await this.page.mouse.move(310, 95);
      if (await this.page.locator('.watch-workspace.is-idle').count()) await this.wait(300);
      try {
        return await button.click({ timeout: 2500 });
      } catch (err) {
        if (tries >= 4) throw err;
      }
    }
  }
  press(name) {
    return this.tap(this.page.getByRole('button', { name, exact: true }).and(this.page.locator(':visible')).first());
  }

  async toVideo() {
    await this.press('Watch');
    await this.page.locator('.fv').waitFor();
  }
  async toFilm() {
    await this.toVideo();
    await this.stage.waitFor();
    await this.wait(300);
  }
  async toRead() {
    await this.press('Read');
    await this.page.locator('.rd-scroll').waitFor();
    await this.wait(700);
  }

  async place() {
    const { beat, word } = await this.stage.evaluate((el) => ({ ...el.dataset }));
    return { beat: Number(beat), word: Number(word) };
  }
  async assertPlace(expected, message) {
    assert.deepEqual(await this.place(), expected, message);
  }
  /** The first word of the film that is said after an action, counted from the film's beginning */
  async firstFilmWordAfter(act) {
    const skip = await this.wordsSaid();
    await act();
    return this.firstFilmWord(skip);
  }
  /** The first word of the film that was said once `skip` words had been said */
  firstFilmWord(skip) {
    return until(async () => {
      const said = await this.page.evaluate((skip) => window.testSaid.slice(skip), skip);
      const place = said.map(placeInFilm).find(Boolean);
      return place && { number: filmWord(place) };
    }, 'the film is heard').then(({ number }) => number);
  }
}

async function openFilm(reader, options, { film = FILM, make, more, isWatching = true } = {}) {
  const paper = await reader.addPaper(make, more);
  if (film) await reader.addFilm(paper, film);
  const device = await reader.device({ films: true, ...options });
  const open = async () => {
    const screen = new FilmScreen(await device.visit(`paper/${paper}/read`), device);
    await screen.ready();
    return screen;
  };
  const screen = await open();
  if (isWatching) await screen.toFilm();
  return { paper, device, screen, open };
}

const savedSpot = (reader, paper) => reader.savedSpot(paper).spot;

browserTests('An explainer film', () => {
  browserTest('is made when it is asked for, while the paper is read on', async (reader) => {
    const { screen } = await openFilm(reader, {}, { film: null, isWatching: false });
    reader.services.film = FILM;
    reader.services.filmDelay = 1500;
    await screen.toVideo();
    await screen.card('checks each statement').waitFor();
    assert.equal(reader.services.filmSteps, 0, 'it was made without asking');
    await screen.press('Make the video');
    await screen.card('Looking at Figure 1').waitFor();
    // Ready before Watch is opened again, it would take over from the voice
    let finish;
    reader.services.filmHeld = new Promise((done) => (finish = done));

    await screen.toRead();
    await screen.tapSentence(6);
    await screen.wait(1200);
    assert(await screen.isPlaying());
    await screen.toVideo();
    await screen.card('Making the video').waitFor();
    finish();
    // It doesn't cut the voice off when it is ready
    await screen.card('The video is ready').waitFor();
    assert(await screen.isPlaying(), 'the reading was cut off');
    assert.equal(reader.services.filmSteps, 4);
    const first = await screen.firstFilmWordAfter(() => screen.press('Watch the video'));
    assert.equal(first, 0);
    await screen.stage.waitFor();
    await until(() => screen.isPlaying(), 'the film plays');
  });

  browserTest('opens from the page of its paper', async (reader) => {
    const paper = await reader.addPaper();
    await reader.addFilm(paper, FILM);
    const device = await reader.device({ films: true });
    const screen = new FilmScreen(await device.visit(`paper/${paper}`), device);
    await screen.page.getByRole('button', { name: 'Watch', exact: true }).click();
    await screen.stage.waitFor();
    await screen.assertPlace({ beat: 0, word: 0 });
  });

  browserTest('is made while the app is closed, and is there when it is opened again', async (reader) => {
    const { paper, screen, device } = await openFilm(reader, {}, { film: null, isWatching: false });
    reader.services.film = FILM;
    reader.services.filmDelay = 400;
    await screen.toVideo();
    await screen.press('Make the video');
    await screen.card('close Smart Paper').waitFor();
    await until(() => reader.services.filmSteps > 0, 'it was begun');
    await screen.page.close();
    await until(() => reader.services.filmSteps === 4, 'every step is taken without the app');

    const page = await device.visit(`paper/${paper}`);
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    await new FilmScreen(page, device).stage.waitFor();
    assert.equal(reader.services.filmSteps, 4, 'it was made only once');
  });

  browserTest('is followed on after a reload, and made without a signal in between', async (reader) => {
    const { screen } = await openFilm(reader, {}, { film: null, isWatching: false });
    reader.services.film = FILM;
    reader.services.filmDelay = 1200;
    await screen.toVideo();
    await screen.press('Make the video');
    await screen.card('Looking at Figure 1').waitFor();
    await screen.device.context.setOffline(true);
    const steps = reader.services.filmSteps;
    await until(() => reader.services.filmSteps > steps, 'it goes on without the app');
    // Ready before the page is back, it would show at once
    let finish;
    reader.services.filmHeld = new Promise((done) => (finish = done));
    await screen.card('There is no connection. The video is being made all the same').waitFor();
    await screen.device.context.setOffline(false);
    // The library says that it was begun
    await screen.page.route('**/film', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: { film: null, progress: { done: 0.5, doing: 'Writing' } } }) : route.continue()
    );
    await screen.reload();
    await screen.card('Writing').waitFor();
    finish();
    await screen.page.getByRole('button', { name: 'Play the video' }).waitFor();
    assert.equal(reader.services.filmSteps, 4);
  });

  browserTest('goes on quietly when the phone broke a request off, as it does while another app is on the screen', async (reader) => {
    const { screen } = await openFilm(reader, {}, { film: null, isWatching: false });
    const { page } = screen;
    const making = { film: null, progress: { done: 0.1, doing: 'Writing' } };
    const sentAt = [];
    let answer;
    // The first is answered, the next two are broken off, and the last takes its time
    await page.route('**/film', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { film: null, progress: null } });
      sentAt.push(performance.now());
      if (sentAt.length === 1) return route.fulfill({ json: making });
      if (sentAt.length <= 3) return route.abort('connectionreset');
      await new Promise((done) => (answer = done));
      await route.fulfill({ json: { film: null, progress: { done: 0.2, doing: 'Checking' } } }).catch(() => {});
    });
    const showApp = (isShown) =>
      page.evaluate((isShown) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !isShown });
        document.dispatchEvent(new Event('visibilitychange'));
      }, isShown);
    await screen.toVideo();
    await screen.press('Make the video');
    await until(() => sentAt.length === 2, 'the request that is broken off');
    await showApp(false);
    await screen.wait(300);
    assert.match(await page.locator('.fv-making').innerText(), /Writing/);

    // An iPhone lets a request fail that is sent the moment the app is back
    const backAt = performance.now();
    await showApp(true);
    await until(() => sentAt.length === 3, 'it tries again');
    assert(sentAt[2] - backAt > 800, `it tried again ${Math.round(sentAt[2] - backAt)} ms after the app was back`);
    // Broken off again and again, it says so, but not that the phone has no connection
    await screen.card('The connection broke off.').waitFor();
    await until(() => sentAt.length === 4, 'it tries once more', 15_000);
    await screen.card('Writing').waitFor({ timeout: 2000 });
    answer();
    await screen.card('Checking').waitFor();
    answer();
  });

  browserTest('leaves room for the clock of an app on the Home Screen, and is as dark behind it, before it is made and while it plays', async (reader) => {
    const opening = async (film) => {
      const { screen } = await openFilm(reader, {}, { film, isWatching: false });
      const { page } = screen;
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
      await page.reload();
      const devtools = await page.context().newCDPSession(page);
      await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34 } });
      await screen.toVideo();
      return page;
    };
    for (const [film, shown] of [[null, '.fv-card'], [FILM, '.fv-stage']]) {
      const page = await opening(film);
      await page.locator(shown).waitFor();
      const png = (await page.screenshot({ clip: { x: 100, y: 10, width: 40, height: 40 } })).toString('base64');
      const [light] = await page.evaluate(async (png) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const canvas = new OffscreenCanvas(1, 1).getContext('2d');
        canvas.drawImage(picture, 0, 0, 1, 1);
        return canvas.getImageData(0, 0, 1, 1).data;
      }, png);
      assert(light < 40, `the strip behind the clock is as light as ${light} of 255 over ${shown}`);
      const { y } = await page.getByRole('button', { name: 'Back', exact: true }).boundingBox();
      assert(y >= 62, `the way back is ${y} px from the top over ${shown}, behind the clock`);
    }
  });

  browserTest('says why it could not be made, and tries again', async (reader) => {
    const { screen } = await openFilm(reader, { desktop: true }, { film: null, isWatching: false });
    reader.services.film = FILM;
    reader.services.filmRefuses = 'Your OpenRouter credit is used up. Add some and try again.';
    await screen.toVideo();
    await screen.press('Make the video');
    await screen.card('credit is used up').waitFor();
    reader.services.filmRefuses = '';
    await screen.press('Try again');
    await screen.page.getByRole('button', { name: 'Play the video' }).waitFor();
  });

  browserTest('says where a key goes when there is none, and leads to the text instead', async (reader) => {
    reader.services.settings = { OPENROUTER_API_KEY: '' };
    const { screen } = await openFilm(reader, {}, { film: null, isWatching: false });
    await screen.toVideo();
    await screen.card('needs an OpenRouter key').waitFor();
    assert.equal(await screen.button('Make the video').count(), 0);
    await screen.press('Open Settings');
    await screen.page.getByRole('dialog').first().waitFor();
    await screen.page.keyboard.press('Escape');
    await screen.press('Follow the text instead');
    await screen.page.locator('.vd-scroll').waitFor();
    // It is remembered
    await screen.page.reload();
    await screen.page.locator('.vd-scroll').waitFor();
    await screen.press('Watch options');
    await screen.press('Watch the video instead');
    await screen.card('A video about this paper').waitFor();
  });

  for (const desktop of [false, true]) {
    for (const round of [1, 2, 3]) browserTest(`and the text each keep their place to the word, on a ${desktop ? 'computer' : 'phone'}, round ${round}`, async (reader) => {
      const { paper, screen: first, open } = await openFilm(reader, { desktop }, { isWatching: false });
      let screen = first;
      await screen.tapSentence(12);
      let film = { beat: 0, word: 0 };
      for (let i = 0; i < 2; i++) {
        await screen.wait(reader.random(700, 2200));
        await screen.pause();
        const spot = await screen.spot();
        await reader.waitUntilSaved(paper, spot);

        await screen.toFilm();
        await screen.assertPlace(film, 'the film was somewhere else');
        const went = await screen.firstFilmWordAfter(() => screen.press(film.beat || film.word ? 'Play' : 'Play the video'));
        assert.equal(went, filmWord(film), 'the film went on somewhere else');
        await screen.wait(reader.random(900, 3200));
        await screen.press('Pause');
        await screen.wait(150);
        film = await screen.place();
        if (!desktop) {
          await screen.page.setViewportSize(SIDEWAYS);
          await screen.wait(500);
          await screen.assertPlace(film, 'turning the phone moved the film');
          await screen.page.setViewportSize({ width: 390, height: 664 });
          await screen.wait(300);
        }
        if (i === 0 && round % 2) {
          await screen.reload();
          await screen.stage.waitFor();
          await screen.assertPlace(film, 'after a reload');
        }
        if (i === 0 && !(round % 2)) {
          await screen.close();
          screen = await open();
          await screen.stage.waitFor();
          await screen.assertPlace(film, 'after it was closed');
        }

        await screen.wait(SETTLE_MS);
        assert.deepEqual(savedSpot(reader, paper), { ...savedSpot(reader, paper), segmentIndex: spot.passage, word: spot.word }, 'watching moved the reading spot');
        await screen.toRead();
        await screen.assertSpot(spot, 'watching moved the reading spot on the screen');
        await screen.assertVisible('the reading spot is off the screen');
        await screen.play();
      }
    });
  }

  browserTest('is where it was a week later, and the text on another device too', async (reader) => {
    const { paper, screen, device } = await openFilm(reader, {}, { isWatching: false });
    const spot = await screen.listenFrom(20);
    await screen.toFilm();
    await screen.press('Play the video');
    await screen.wait(8000);
    await screen.press('Pause');
    const film = await screen.place();
    assert(film.beat > 0);
    await screen.wait(SETTLE_MS);
    await screen.close();
    await device.context.clock.install({ time: Date.now() + 7 * 86_400_000 });
    const later = new FilmScreen(await device.visit(`paper/${paper}/read`), device);
    await later.stage.waitFor();
    await later.assertPlace(film, 'a week later');

    const other = await reader.device({ films: true, desktop: true });
    const elsewhere = await other.open(paper);
    await elsewhere.assertSpot(spot, 'the text on another device');
  });

  browserTest('takes over from the voice in the same tap, and only one of them speaks', async (reader) => {
    const { screen } = await openFilm(reader, { onSilent: true }, { isWatching: false });
    await screen.tapSentence(6);
    await screen.wait(1500);
    // An iPhone on silent only lets a voice start in the tap itself
    await screen.press('Watch');
    await screen.stage.waitFor();
    await screen.wait(2500);
    const said = (await screen.page.evaluate(() => window.testSaid)).map(placeInFilm);
    const film = said.slice(said.findIndex(Boolean));
    assert(film.length > 3 && film.every(Boolean), 'the paper was read on');
    // Read is quiet, and where the voice was
    await screen.toRead();
    assert(!(await screen.isPlaying()), 'something still plays');
    assert.equal((await screen.spot()).passage, 6, 'the text moved');
  });

  browserTest('shows the passage a sentence rests on, and goes on afterwards', async (reader) => {
    const { paper, screen } = await openFilm(reader, {}, { isWatching: false });
    const spot = await screen.listenFrom(6, 1200);
    await reader.waitUntilSaved(paper, spot);
    await screen.toFilm();
    await screen.press('Play the video');
    await until(async () => (await screen.place()).beat === 1, 'the second beat', 20_000);
    await screen.wait(1500);
    await screen.tap(screen.page.getByRole('button', { name: /^Open the source/ }));

    const marked = screen.page.locator('[data-note="film-source"]');
    await marked.first().waitFor();
    const letters = (text) => text.replace(/\s+/g, '');
    assert.equal(letters((await marked.allTextContents()).join('')), letters(LOOKED_UP.quote));
    await screen.wait(900);
    const box = await marked.first().boundingBox();
    assert(box.y > 50 && box.y < 600, 'the words are not on the screen');
    const said = await screen.wordsSaid();
    await screen.wait(1200);
    assert.equal(await screen.wordsSaid(), said, 'the film played on');
    await screen.assertSpot(spot, 'looking something up moved the reading spot');
    assert.equal(await screen.backToVoice.count(), 0, 'two ways back');

    await screen.press('Back to the video');
    await screen.stage.waitFor();
    await until(() => screen.isPlaying(), 'the film goes on');
    await screen.press('Pause');
    assert.equal((await screen.place()).beat, 1);
    assert.equal(savedSpot(reader, paper).segmentIndex, spot.passage);

    // Or stay
    await screen.tap(screen.page.getByRole('button', { name: /^Open the source/ }));
    await marked.first().waitFor();
    await screen.press('Stay in the text');
    await until(async () => (await marked.count()) === 0, 'the mark is gone');
    assert.equal(await screen.button('Back to the video').count(), 0);
    await screen.assertSpot(spot, 'staying moved the reading spot');
    const went = await screen.firstWordAfter(() => screen.play(), spot);
    assert.equal(went, wordNumber(spot), 'the voice went on somewhere else');
  });

  for (const desktop of [false, true]) {
    browserTest(`waits for a call in the whole window, and goes on from its word, on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const { paper, screen } = await openFilm(reader, { desktop });
      const { page } = screen;
      reader.services.answers = 'It is trained on short runs only.';
      if (desktop) await screen.press('Full screen');
      await screen.press('Play the video');
      await until(async () => (await screen.place()).beat === 1, 'the second beat', 20_000);
      await screen.tap(page.locator('.call-button:visible').first());
      await until(async () => /Listening/.test(await screen.callWords()), 'the call listens', ANSWERED_MS);
      assert(await screen.isPlaying(), 'the film stopped when the call began');

      reader.services.hears = 'What does this mean?';
      await screen.talk();
      await until(async () => !(await screen.isPlaying()), 'the film waits');
      const waitsAt = await screen.place();
      const skip = await screen.wordsSaid();
      await until(async () => /short runs/.test(await screen.callWords()), 'the answer is shown');
      await screen.assertPlace(waitsAt, 'the film moved during the answer');
      assert(await page.locator(desktop ? '.fv' : '.is-theater .fv').count(), 'the call left the film');
      await until(() => screen.isPlaying(), 'the film goes on', ANSWERED_MS);
      // Where it is by now depends on how busy the machine is
      const moved = (await screen.firstFilmWord(skip)) - filmWord(waitsAt);
      assert(moved >= 0 && moved <= 1, `it went on ${moved} words further`);

      const told = String(reader.services.asked.find((m) => /What does this mean/.test(m.at(-1).content))?.at(-1).content);
      assert.match(told, /explainer film/);
      assert(told.includes(FILM.scenes[1].text) && told.includes(FILM.scenes[1].beats[0].say) && told.includes(LOOKED_UP.quote), told);
      const { calls } = await reader.notebook(paper);
      assert.equal(calls[0].turns[0].place.segmentIndex, LOOKED_UP.segment, 'the question has no place in the paper');

      // The same call goes along to the text, which then waits in the same way
      await screen.toRead();
      assert(!(await screen.isPlaying()));
      assert.match(await screen.callWords(), /Listening/);
      await screen.play();
      await screen.talk();
      await until(async () => !(await screen.isPlaying()), 'the reading waits');
      const last = await until(() => reader.services.asked.length > 1 && String(reader.services.asked.at(-1).at(-1).content), 'the second question');
      assert.match(last, /The reading is at passage/);
      await until(() => screen.isPlaying(), 'the reading goes on', ANSWERED_MS);

      await screen.tap(page.locator('.call-button:visible, .call-end:visible').first());
      await screen.toFilm();
      await screen.wait(500);
      assert.equal((await reader.notebook(paper)).calls.length, 1, 'a second call was written down');
    });
  }

  browserTest('is what the chat knows about', async (reader) => {
    const { screen } = await openFilm(reader, { desktop: true });
    await screen.press('Play the video');
    await until(async () => (await screen.place()).beat === 1, 'the second beat', 20_000);
    await screen.press('Pause');
    const place = await screen.place();
    await screen.press('Chat about this paper');
    await screen.page.locator('textarea:visible').fill('Why does this matter?');
    await screen.page.keyboard.press('Enter');
    const asked = await until(() => reader.services.asked.length && JSON.stringify(reader.services.asked[0]), 'the question arrives');
    assert(asked.includes(FILM.scenes[1].beats[0].say), 'the AI does not know what is on the stage');
    await screen.assertPlace(place, 'the chat moved the film');
  });

  browserTest('waits for a voice note, which stands at the passage that the sentence rests on', async (reader) => {
    const { paper, screen } = await openFilm(reader);
    reader.services.hears = 'Compare this with our own runs.';
    await screen.press('Play the video');
    await until(async () => (await screen.place()).beat === 1, 'the second beat', 20_000);
    await screen.press('Voice note here');
    await until(async () => !(await screen.isPlaying()), 'the film waits');
    const waitsAt = filmWord(await screen.place());
    const skip = await screen.wordsSaid();
    await screen.talk();
    const { place, note } = await until(async () => (await reader.notebook(paper)).notes[0], 'the note is saved');
    assert.match(note, /our own runs/);
    assert.equal(place.from[0], LOOKED_UP.segment);
    await until(() => screen.isPlaying(), 'the film goes on', ANSWERED_MS);
    // Where it is by now depends on how busy the machine is
    const moved = (await screen.firstFilmWord(skip)) - waitsAt;
    assert(moved >= 0 && moved <= 1, `it went on ${moved} words further`);
  });

  for (const [name, options, viewport] of [
    ['a computer', { desktop: true }],
    ['a computer in full screen', { desktop: true, full: true }],
    ['a phone', {}],
    ['a phone held sideways', {}, SIDEWAYS],
  ]) {
    browserTest(`pauses and plays with a press anywhere on it, on ${name}`, async (reader) => {
      const { screen } = await openFilm(reader, options);
      const { page } = screen;
      if (viewport) await page.setViewportSize(viewport);
      if (options.full) {
        await screen.press('Full screen');
        await page.waitForFunction(() => document.fullscreenElement);
      }
      const { width, height } = page.viewportSize();
      const spots = [[0.5, 0.4], [0.06, 0.5], [0.5, 0.72], [0.9, 0.35]].map(([x, y]) => [width * x, height * y]);
      const press = async ([x, y]) => {
        await (options.desktop ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
        await screen.wait(200);
      };
      const isPlaying = () => screen.stage.locator('.fs:not(.is-still)').count();
      assert(!(await isPlaying()), 'it plays before anyone asked');
      for (const spot of spots) {
        await press(spot);
        assert(await isPlaying(), `a press at ${spot} does not play`);
        // The buttons are gone by then
        if (spot === spots[1]) await page.locator('.is-idle').waitFor();
        await press(spot);
        assert(!(await isPlaying()), `a press at ${spot} does not pause`);
        assert(!(await page.locator('.is-idle').count()), 'the buttons stay away');
        const place = await screen.place();
        await screen.wait(400);
        await screen.assertPlace(place, 'the place moved while it was paused');
      }
      if (options.desktop) return;
      // A finger can land on a button that nobody sees
      for (const button of ['Back', 'Forward 15 seconds']) {
        const { x, y, width, height } = await screen.button(button).boundingBox();
        await press(spots[0]);
        await page.locator('.is-idle').waitFor();
        await screen.wait(500);
        const before = (await screen.place()).beat;
        await press([x + width / 2, y + height / 2]);
        assert(!(await isPlaying()), `a tap on the hidden "${button}" does not pause`);
        assert((await screen.place()).beat - before <= 1, `a tap on the hidden "${button}" jumped`);
      }
    });
  }

  for (const [menu, inside, desktop] of [
    [/^Speed/, '.speed', true],
    ['Watch options', '.rd-look-menu', true],
    ['Watch options', '.rd-look-menu', false],
  ]) {
    browserTest(`plays on when a press only closes a menu: ${inside} on a ${desktop ? 'computer' : 'phone'}`, async (reader) => {
      const { screen } = await openFilm(reader, { desktop });
      const { page } = screen;
      const isPlaying = () => screen.stage.locator('.fs:not(.is-still)').count();
      const { width, height } = page.viewportSize();
      const press = async () => {
        await (desktop ? page.mouse.click(width * 0.3, height * 0.5) : page.touchscreen.tap(width * 0.3, height * 0.8));
        await screen.wait(200);
      };
      const open = async () => {
        await screen.tap(page.getByRole('button', { name: menu }).and(page.locator(':visible')).first());
        await page.locator(inside).waitFor();
      };
      if (!(await isPlaying())) await press();
      await open();
      await press();
      assert.equal(await page.locator(inside).count(), 0, 'the menu stays open');
      assert(await isPlaying(), 'closing the menu paused the video');
      await press();
      assert(!(await isPlaying()), 'the next press does not pause');
      await open();
      await press();
      assert.equal(await page.locator(inside).count(), 0, 'the menu stays open');
      assert(!(await isPlaying()), 'closing the menu played the video');
    });
  }

  browserTest('ends with a choice, and neither finishes the paper nor goes on to the next', async (reader) => {
    const { paper, screen } = await openFilm(reader, {}, { isWatching: false });
    const next = await reader.addPaper(shortPaper, { title: 'The next one' });
    await reader.api('queue', { method: 'PUT', body: { paperIds: [next] } });
    const spot = await screen.listenFrom(9, 1000);
    await screen.toFilm();
    // The timeline goes near the end
    await screen.clickTimeline(0.93);
    assert.equal((await screen.place()).beat, LAST_BEAT);
    if (!(await screen.isPlaying())) await screen.press('Play');
    await screen.page.getByText('That was the video.').waitFor({ timeout: 20_000 });
    await screen.wait(1000);
    const { papers } = await reader.api('papers');
    assert.notEqual(papers.find((p) => p.id === paper).shelf, 'read');
    assert(screen.page.url().includes(paper), 'another paper opened');

    await screen.reload();
    await screen.stage.waitFor();
    const again = await screen.firstFilmWordAfter(() => screen.press('Watch again'));
    assert.equal(again, 0);
    await screen.page.locator('.timeline-track:visible').first().waitFor();
    await screen.toRead();
    await screen.assertSpot(spot, 'the film moved the reading spot');
  });

  browserTest('can be watched while the paper is marked as finished', async (reader) => {
    const { paper, screen } = await openFilm(reader, { desktop: true });
    await screen.press('Play the video');
    await screen.wait(800);
    await screen.press('Mark as finished');
    await screen.page.getByRole('dialog', { name: 'You finished this paper' }).getByRole('button', { name: 'Done', exact: true }).click();
    await until(async () => (await reader.api('papers')).papers.find((p) => p.id === paper).shelf === 'read', 'the library has it');
    assert(await screen.isPlaying(), 'the film stopped');
  });

  for (const reducedMotion of ['no-preference', 'reduce']) {
    browserTest(`clears the stage for the next scene${reducedMotion === 'reduce' ? ', also where animations are turned off' : ''}`, async (reader) => {
      const more = { 10: { type: 'figure', figureLabel: 'Figure 1', figureCaption: 'Two curves.' } };
      const panels = [{ id: 'A', name: 'without', box: [0, 0, 0.5, 1] }, { id: 'B', name: 'with', box: [0.5, 0, 0.5, 1] }];
      const figure = { id: 's6', chapter: 'The figure', kind: 'figure', segment: 10, heading: 'The two curves', panels, beats: [{ say: 'On the right is the second curve, which stays far below the first one all the time.', sources: [source(10)], cues: [{ do: 'focus', panels: ['B'] }] }] };
      const film = { ...FILM, scenes: [...FILM.scenes.slice(0, 2), figure, ...FILM.scenes.slice(2)] };
      const make = (title) => {
        const paper = longPaper(title);
        return { ...paper, segments: paper.segments.map((s, i) => ({ ...s, ...more[i] })) };
      };
      const { screen } = await openFilm(reader, { desktop: true, context: { reducedMotion } }, { film, make });
      await screen.press('Play the video');
      const onStage = screen.page.locator('.fs-actor');
      const sheet = screen.page.locator('.fs-sheet');
      const shot = () => sheet.evaluate((el) => el.style.transform);
      for (const scene of ['.fs-statement', '.fs-figure']) {
        await onStage.locator(scene).waitFor({ timeout: 20_000 });
        const whole = scene === '.fs-figure' && (await shot());
        // The figure and the words beside it are two
        await until(async () => (await onStage.count()) === (whole ? 2 : 1), 'what came before has left the stage', 3000);
        if (whole && reducedMotion === 'no-preference') await until(async () => (await shot()) !== whole, 'the camera goes to the panel', 3000);
        if (whole) assert.match(await sheet.getAttribute('class'), /is-dim/, 'the other panel is as bright');
      }
    });
  }

  // A movement that never ends has the graphics card draw the whole stage again for every frame of the screen
  for (const reducedMotion of ['no-preference', 'reduce']) {
    browserTest(`moves nothing without a pause, ${reducedMotion === 'reduce' ? 'where animations are turned off' : 'and drifts in small steps'}`, async (reader) => {
      const { screen } = await openFilm(reader, { desktop: true, context: { reducedMotion } });
      await screen.press('Play the video');
      const { words, moving } = await screen.page.evaluate(async () => {
        const words = new Set();
        const moving = new Set();
        const isStepped = (a) => [a.effect.getTiming(), ...a.effect.getKeyframes()].some(({ easing }) => easing.startsWith('steps('));
        for (const end = performance.now() + 4000; performance.now() < end; ) {
          words.add(document.querySelector('.fv-stage').dataset.word);
          for (const a of document.querySelector('.fs').getAnimations({ subtree: true })) {
            const { target } = a.effect;
            const isEndless = a.effect.getTiming().iterations === Infinity;
            if (target.closest('.fs-rail li') || (isEndless && !isStepped(a))) moving.add(`${target.className || target.tagName} in ${target.parentElement.className || target.parentElement.tagName}`);
          }
          await new Promise((done) => setTimeout(done, 40));
        }
        return { words: words.size, moving: [...moving] };
      });
      assert(words > 3, 'the video does not play');
      assert.deepEqual(moving, []);
    });
  }

  browserTest('has its voice recorded once, a little ahead', async (reader) => {
    reader.services.studio = true;
    // Long beats, so that not all of them are near
    const long = { ...FILM, scenes: Array.from({ length: 4 }, (_, n) => FILM.scenes.map((s) => ({ ...s, id: `${s.id}-${n}`, beats: s.beats.map((b) => ({ ...b, say: `Round ${n}. ${b.say}` })) }))).flat() };
    const { screen, paper } = await openFilm(reader, {}, { film: long });
    await screen.press('Play the video');
    await screen.recordingPlays();
    await screen.wait(1500);
    const texts = () => reader.services.recorded.map(([, text]) => text);
    const made = texts().length;
    assert(made >= 2 && made < 24, `${made} recordings were made ahead`);
    assert.equal(new Set(texts()).size, made, 'something was recorded twice');
    await screen.press('Pause');
    await screen.wait(SETTLE_MS);
    const before = [...texts()];

    // Another device has the same recordings
    const other = await reader.device({ films: true });
    const there = new FilmScreen(await other.visit(`paper/${paper}/read`), other);
    await there.ready();
    await there.toFilm();
    await there.press('Play the video');
    await there.recordingPlays();
    assert.equal(texts().filter((t) => t === before[0]).length, 1, 'it was recorded again');
  });

  browserTest('is not recorded again on a device that keeps nothing', async (reader) => {
    reader.services.studio = true;
    const { screen, device, paper } = await openFilm(reader, {}, { isWatching: false });
    await device.context.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await screen.reload();
    await screen.toFilm();
    await screen.press('Play the video');
    await screen.recordingPlays();
    await screen.press('Pause');
    await screen.wait(SETTLE_MS);
    const made = reader.services.recorded.length;
    // Elsewhere in the app, which doesn't ask the library for its recordings again
    await screen.page.evaluate(() => (location.hash = '#/library'));
    await screen.page.locator('.fv').waitFor({ state: 'detached' });
    await screen.page.evaluate((id) => (location.hash = `#/paper/${id}/read`), paper);
    await screen.ready();
    if (await screen.page.locator('.rd-run').count()) await screen.toFilm();
    // On a busy machine the film got further than its first word, and then has no button in the middle
    await screen.press('Play');
    await screen.wait(SETTLE_MS);
    assert(await screen.isPlaying(), 'the film did not go on');
    const texts = reader.services.recorded.map(([, text]) => text);
    assert(made > 0);
    assert.equal(new Set(texts).size, texts.length, 'something was recorded twice');
  });
});
