// Deploys the Worker that makes the videos (wrangler.films.toml), but only when it has changed and no video is being
// made: a new version stops the video it is at, because the AI key is held in memory only.
// `npm run deploy:films -- --now` skips both.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('.', import.meta.url)));
const CONFIG = 'wrangler.films.toml';
const DATABASE = 'smart-paper-db';
const LONGEST_WAIT_MS = 8 * 60_000;
const LOOK_EVERY_MS = Number(process.env.FILMS_LOOK_EVERY_MS ?? 15_000);
// Between two steps, and while it rests after a failure (up to a minute), a video that is being made is nobody's turn
const REST_MS = 90_000;

const wrangler = (args, options = {}) =>
  execFileSync('npx', ['--yes', 'wrangler@4', ...args, '--config', CONFIG], { cwd: root, encoding: 'utf8', ...options });

/** What would be deployed, as a short code: the bundled files and the settings. */
function codeOfThisVersion() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-paper-films-'));
  try {
    wrangler(['deploy', '--dry-run', '--outdir', out], { stdio: ['ignore', 'ignore', 'inherit'] });
    const hash = createHash('sha256').update(fs.readFileSync(path.join(root, CONFIG)));
    // The README holds the time, and the map the folder it was built in
    const files = fs.readdirSync(out).filter((name) => name !== 'README.md' && !name.endsWith('.map'));
    if (!files.length) throw new Error('wrangler built nothing.');
    for (const name of files.sort()) hash.update(`\0${name}\0`).update(fs.readFileSync(path.join(out, name)));
    return hash.digest('hex').slice(0, 20);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/** The code of the version that is live. Null when there is none, or it can't be read. */
function codeOfTheLiveVersion() {
  try {
    const { versions } = JSON.parse(wrangler(['deployments', 'status', '--json']));
    if (versions.length !== 1) return null;
    const live = JSON.parse(wrangler(['versions', 'view', versions[0].version_id, '--json']));
    return live.annotations?.['workers/tag'] ?? null;
  } catch {
    return null;
  }
}

function videosBeingMade() {
  const now = Date.now();
  const answer = wrangler([
    'd1', 'execute', DATABASE, '--remote', '--json', '--command',
    `SELECT COUNT(*) AS busy FROM paper_films WHERE busy_until > ${now} OR (work_json IS NOT NULL AND updated_at > ${now - REST_MS})`,
  ]);
  const busy = JSON.parse(answer)[0]?.results?.[0]?.busy;
  if (typeof busy !== 'number') throw new Error('Could not read whether a video is being made.');
  return busy;
}

const code = codeOfThisVersion();
if (!process.argv.includes('--now')) {
  if (codeOfTheLiveVersion() === code) {
    console.log('The Worker for videos is live as it is here. Nothing to deploy.');
    process.exit(0);
  }
  const until = Date.now() + LONGEST_WAIT_MS;
  for (let told = false; videosBeingMade(); told = true) {
    if (Date.now() > until) {
      console.error('A video is still being made, so nothing was deployed. Try again later, or stop it with `npm run deploy:films -- --now`.');
      process.exit(1);
    }
    if (!told) console.log('Waiting for a video that is being made, for 8 minutes at most…');
    await sleep(LOOK_EVERY_MS);
  }
}
wrangler(['deploy', '--tag', code], { stdio: 'inherit' });
