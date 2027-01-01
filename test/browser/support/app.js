// What the browser tests are written with. Each test file has its own server and browser, and each test its own
// reader, with an empty library and services of their own, so all of them can run side by side.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { chromium, devices } from 'playwright';
import { longPaper } from './paper.js';
import { Screen } from './screen.js';
import { READER_COOKIE, startServer } from './server.js';
import { pretendMicrophone, pretendVoice } from './voice.js';

const PICTURES = path.resolve(import.meta.dirname, '../.failures');
const WEEK_MS = 7 * 86_400_000;
/** Claude's sandboxes have a Chromium that Playwright does not find by itself when versions differ */
const SANDBOX_CHROMIUM = '/opt/pw-browsers/chromium';
/** Pauses fall at random moments. The seed is printed when a test fails; SEED=<number> repeats those moments. */
const SEED = Number(process.env.SEED) || Math.floor(Math.random() * 1e9);

/** Tests of one file at a time. They mostly wait for the voice, so there can be more than the machine has cores. */
const TOGETHER = Number(process.env.TOGETHER) || 5;

const BROWSER_ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  // Nothing on the page may need the network. The browser finds no other site, also where a proxy would look for it.
  // Asking a test about every request costs more.
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost',
  '--proxy-server=direct://',
  // Each test has a new page that lives for seconds, too short to win back the time spent on optimizing its code
  '--js-flags=--no-turbofan --no-maglev',
];

const server = await startServer();
const browser = await launch();
after(async () => {
  await browser.close();
  await server.close();
});

function launch() {
  const options = { args: BROWSER_ARGS };
  const own = fs.existsSync(chromium.executablePath());
  return chromium.launch(own || !fs.existsSync(SANDBOX_CHROMIUM) ? options : { ...options, executablePath: SANDBOX_CHROMIUM });
}

/** The tests of one file */
export function browserTests(subject, define) {
  describe(subject, { concurrency: TOGETHER }, define);
}

/**
 * A test with a reader of its own.
 * @param {string} name
 * @param {(reader: Reader) => Promise<void>} run
 */
export function browserTest(name, run) {
  test(name, { timeout: 180_000 }, async (t) => {
    const reader = new Reader(name);
    try {
      await run(reader);
      assert.deepEqual(reader.pageErrors, [], 'errors on the page');
    } catch (err) {
      t.diagnostic(`SEED=${SEED}`);
      for (const message of reader.pageErrors) t.diagnostic(`Error on the page: ${message}`);
      await reader.takePictures(t);
      throw err;
    } finally {
      await reader.leave();
    }
  });
}

let readers = 0;

class Reader {
  constructor(testName) {
    this.id = `reader-${process.pid}-${++readers}`;
    this.testName = testName;
    /** What the services around the app do for this reader, and what reached them. See server.js. */
    this.services = server.admit(this.id);
    this.papers = 0;
    this.notes = 0;
    this.contexts = [];
    this.pageErrors = [];
    this.dice = SEED + readers;
  }

  /** A whole number from `from` up to, not including, `to` */
  random(from, to) {
    this.dice = (this.dice * 1103515245 + 12345) % 2147483648;
    return from + Math.floor((this.dice / 2147483648) * (to - from));
  }

  async api(pathname, { method = 'GET', body } = {}) {
    const response = await fetch(`${server.origin}/api/${pathname}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: `${READER_COOKIE}=${this.id}` },
      body: body && JSON.stringify(body),
    });
    assert(response.ok, `${method} /api/${pathname} answered ${response.status}`);
    return response.json();
  }

  /** Puts a paper in the library and answers its id */
  async addPaper(make = longPaper, more) {
    const paper = make(`${this.id}-paper-${++this.papers}`, more);
    await this.api('papers', { method: 'POST', body: { paper } });
    return paper.id;
  }

  /** Keeps the file that a paper was uploaded as */
  async addOriginal(paperId, file) {
    const response = await fetch(`${server.origin}/api/papers/${paperId}/original`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', cookie: `${READER_COOKIE}=${this.id}` },
      body: file,
    });
    assert(response.ok, `The file was not kept: ${response.status}`);
  }

  /** Puts a finished film of a paper in the library */
  async addFilm(paperId, film) {
    server.putFilm(this.id, paperId, film);
  }

  /** Puts a note on words `from` to `to` of a passage */
  async addNote(paper, note, { passage, from, to }) {
    // Note ids are unique in the whole database
    const id = `${this.id}-note-${++this.notes}`;
    const body = { quote: 'the model learns', note, place: { from: [passage, from], to: [passage, to] } };
    await this.api(`papers/${paper}/notes/${id}`, { method: 'PUT', body });
  }

  /** The reading spot as the library has it */
  savedSpot(paperId) {
    return server.savedSpot(paperId);
  }

  /** What the reader and the AI wrote on a paper */
  notebook(paperId) {
    return this.api(`papers/${paperId}/notebook`);
  }

  /** Waits until the library has the spot that is on the screen */
  async waitUntilSaved(paperId, { passage, word }) {
    await until(() => {
      const { spot } = this.savedSpot(paperId);
      return spot?.segmentIndex === passage && spot.word === word;
    }, `the library has passage ${passage}, word ${word}`).catch((err) => {
      throw new Error(`${err.message}. It has ${JSON.stringify(this.savedSpot(paperId).spot)}`);
    });
  }

  forgetRecordings(paperId) {
    server.forgetRecordings(paperId);
  }

  /**
   * A browser that has never been here before.
   * @param {object} [options]
   * @param {boolean} [options.desktop] a phone otherwise
   * @param {boolean} [options.aWeekLater]
   * @param {boolean} [options.reportsWords] whether the device's voice says which word it is at, as some don't
   * @param {number} [options.slower]
   * @param {boolean} [options.onSilent] an iPhone that is on silent
   * @param {boolean} [options.clashes] a phone on which the voice and an audio file cut each other off
   * @param {boolean} [options.films] whether Watch shows the explainer film, as it does for a new reader. Otherwise it
   *   follows the text, as for a reader who chose that.
   * @param {object} [options.settings] what this browser has in Settings. The device's voice reads unless the
   *   services have a recorded one.
   * @param {object} [options.context] more of Playwright's context options
   */
  async device({ desktop = false, aWeekLater = false, reportsWords = true, slower = 1, onSilent = false, clashes = false, films = false, settings, context = {} } = {}) {
    const { defaultBrowserType: _, ...phone } = devices['iPhone 14'];
    const device = await browser.newContext({ ...(desktop ? { viewport: { width: 1280, height: 850 } } : phone), ...context });
    this.contexts.push(device);
    device.setDefaultTimeout(15_000);
    await device.addCookies([{ name: READER_COOKIE, value: this.id, url: server.origin }]);
    await device.addInitScript(pretendVoice, { reportsWords, slower, onSilent, clashes });
    await device.addInitScript(pretendMicrophone);
    const { studio } = this.services;
    const readingVoice = studio === 'elevenlabs' ? studio : studio ? 'fish' : 'device';
    await device.addInitScript((s) => {
      if (location.protocol !== 'about:') localStorage.smart_paper_user_settings_v1 ??= JSON.stringify(s);
    }, { readingVoice, ...settings });
    if (!films) {
      await device.addInitScript(() => {
        if (location.protocol !== 'about:') localStorage.smart_paper_video_follows_text ??= '1';
      });
    }
    if (aWeekLater) await device.clock.install({ time: Date.now() + WEEK_MS });
    device.on('page', (page) => page.on('pageerror', (err) => this.pageErrors.push(err.message)));
    return new Device(device);
  }

  async takePictures(t) {
    fs.mkdirSync(PICTURES, { recursive: true });
    const pages = this.contexts.flatMap((c) => c.pages());
    for (const [i, page] of pages.entries()) {
      const file = path.join(PICTURES, `${this.testName.replace(/\W+/g, '-')}-${i + 1}.png`);
      const taken = await page.screenshot({ path: file, timeout: 5000 }).catch(() => null);
      if (taken) t.diagnostic(`Picture: ${path.relative(process.cwd(), file)}`);
    }
  }

  async leave() {
    await Promise.all(this.contexts.map((c) => c.close().catch(() => {})));
  }
}

class Device {
  constructor(context) {
    this.context = context;
  }

  /** Opens a screen of the app by the part of its address after the #/ */
  async visit(route = '') {
    const page = await this.context.newPage();
    await page.goto(`${server.origin}/#/${route}`);
    return page;
  }

  /** Opens a paper to read */
  async open(paperId) {
    const page = await this.visit(`paper/${paperId}/read`);
    const screen = new Screen(page, this);
    await screen.ready();
    return screen;
  }
}

/** A page of a journal that names Times without bringing the font along, with a table between rules */
export function makePdfWithoutFonts() {
  const text = (x, y, size, words) => `BT /F1 ${size} Tf ${x} ${y} Td (${words}) Tj ET`;
  const line = 'the sample was held in water until every part of it had settled and the reading was steady again in';
  const rows = [['Drop', 'Cold', 'Warm', 'Hot'], ['One', '11.7', '22.5', '113.8'], ['Two', '23.4', '40.6', '69.0'], ['Three', '31.2', '48.8', '75.1']];
  const content = [
    text(60, 740, 18, 'How drops of honey settle in water'),
    ...Array.from({ length: 12 }, (_, i) => text(60, 700 - i * 12, 10, line)),
    text(60, 520, 9, 'Table 1. Times for the drops in seconds.'),
    ...rows.flatMap((row, r) => row.map((cell, i) => text(80 + i * 100, 490 - r * 16, 9, cell))),
    ...[505, 484, 434].map((y) => `60 ${y} m 480 ${y} l S`),
    ...Array.from({ length: 20 }, (_, i) => text(60, 400 - i * 12, 10, line)),
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
  ];
  let file = '%PDF-1.4\n';
  const starts = objects.map((object, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const index = file.length;
  file += `xref\n0 6\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${index}\n%%EOF`;
  return Buffer.from(file, 'latin1');
}

/** A small paper as a PDF: a title, an abstract, two sections and a figure, and what a journal prints at the end */
export async function makePdf(title = 'A tiny made-up paper', imprint = '') {
  const page = await browser.newPage();
  await page.setContent(`<h1>${title}</h1><p>Abstract. We study small papers that are very quick to read aloud.</p>
    <h2>1 Introduction</h2><p>This is the first paragraph of this paper, and it is short.</p>
    <svg width="300" height="150"><rect width="200" height="90" fill="red" /></svg><p>Figure 1: A red box.</p>
    <h2>2 Results</h2><p>This is the last paragraph of this paper, and it is shorter.</p>
    ${imprint && `<p><small>${imprint}</small></p>`}`);
  const pdf = await page.pdf();
  await page.close();
  return pdf;
}

/** A paper of many paragraphs as a PDF. Those that begin with "# " are headings. */
export async function makeTextPdf(title, paragraphs) {
  const page = await browser.newPage();
  const body = paragraphs.map((p) => (p.startsWith('# ') ? `<h2>${p.slice(2)}</h2>` : `<p>${p}</p>`)).join('');
  await page.setContent(`<style>body { font: 11pt/1.4 serif } p { margin: 0 0 14pt }</style><h1>${title}</h1>${body}`);
  const pdf = await page.pdf({ margin: { top: '60px', bottom: '60px', left: '60px', right: '60px' } });
  await page.close();
  return pdf;
}

/** A paper of the library as a journal prints it: its title across the page and its passages in two columns */
export async function makeJournalPdf({ title, segments, unread }) {
  const page = await browser.newPage();
  const html = segments.map(({ type, displayText }) => (type === 'heading' ? `<h2>${displayText}</h2>` : type === 'equation' ? '<p class="eq"><i>E = mc</i><sup>2</sup></p>' : `<p>${displayText}</p>`));
  await page.setContent(`<style>body { font: 10pt/1.25 serif; margin: 0 } main { columns: 2; column-gap: 20pt; text-align: justify }
    p { margin: 0 0 6pt } .eq { text-align: center } h2 { font-size: 11pt; margin: 8pt 0 4pt; break-after: avoid }</style>
    <h1>${title}</h1><main>${html.join('')}<h2>References</h2>${(unread ?? []).map((u) => `<p>${u.text}</p>`).join('')}</main>`);
  const pdf = await page.pdf({ format: 'Letter', margin: { top: '60px', bottom: '60px', left: '60px', right: '60px' } });
  await page.close();
  return pdf;
}

/** Asks `look` again and again until it answers something true, and answers that. */
export async function until(look, what, timeout = 12_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const answer = await look();
    if (answer) return answer;
    if (Date.now() > end) throw new Error(`This never happened: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}
