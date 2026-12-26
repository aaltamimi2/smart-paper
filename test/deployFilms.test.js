// The Worker for videos is deployed only when it has changed, and not in the middle of a video

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let folder, state;

// Stands in for `npx --yes wrangler@4 …`: Cloudflare is a folder with a database, the bundle and the live version
const WRANGLER = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(4);
const at = (name) => __dirname + '/' + name;
const after = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(at('calls'), args.join(' ') + '\\n');
if (args.includes('--dry-run')) {
  fs.copyFileSync(at('bundle'), after('--outdir') + '/films.js');
  fs.writeFileSync(after('--outdir') + '/README.md', 'Built at ' + process.hrtime.bigint());
} else if (args[0] === 'deployments') {
  if (!fs.existsSync(at('live'))) process.exit(1);
  console.log(JSON.stringify({ versions: [{ version_id: 'v1', percentage: 100 }] }));
} else if (args[0] === 'versions') {
  console.log(JSON.stringify({ id: args[2], annotations: { 'workers/tag': fs.readFileSync(at('live'), 'utf8') } }));
} else if (args[0] === 'd1') {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(at('database'));
  console.log(JSON.stringify([{ results: db.prepare(after('--command')).all() }]));
  // The video ends while the script waits
  if (fs.existsSync(at('ends'))) db.exec("UPDATE paper_films SET busy_until = 0, work_json = NULL, film_json = '{}'");
} else if (args[0] === 'deploy') {
  fs.writeFileSync(at('live'), after('--tag'));
}
`;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-films-'));
  state = (name) => path.join(folder, name);
  fs.writeFileSync(state('package.json'), '{"type":"commonjs"}');
  fs.writeFileSync(state('npx'), WRANGLER, { mode: 0o755 });
  fs.writeFileSync(state('bundle'), 'export class FilmRoom {}');
  const db = new DatabaseSync(state('database'));
  db.exec(fs.readFileSync(path.join(root, 'cloudflare/schema.sql'), 'utf8'));
  db.close();
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const deploy = (...args) =>
  new Promise((resolve) => {
    fs.writeFileSync(state('calls'), '');
    const env = { ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, FILMS_LOOK_EVERY_MS: '10' };
    execFile(process.execPath, [path.join(root, 'scripts/deploy-films.mjs'), ...args], { env }, (error, stdout, stderr) => {
      const calls = fs.readFileSync(state('calls'), 'utf8').split('\n');
      resolve({
        failed: Boolean(error),
        said: stdout + stderr,
        looks: calls.filter((call) => call.startsWith('d1 ')).length,
        deployed: calls.some((call) => call.startsWith('deploy --tag')),
      });
    });
  });

const film = ({ busyUntil = 0, work = null, updatedAt = 0 }) => {
  const db = new DatabaseSync(state('database'));
  db.prepare('INSERT INTO paper_films (paper_id, owner_id, busy_until, work_json, updated_at) VALUES (?, ?, ?, ?, ?)').run('p', 'me@x.y', busyUntil, work, updatedAt);
  db.close();
};

test('it is deployed the first time, and then only when something in it changed', async () => {
  assert.equal((await deploy()).deployed, true);
  // Also in the middle of a video, since nothing happens to it
  film({ busyUntil: Date.now() + 60_000, work: '{}', updatedAt: Date.now() });
  const again = await deploy();
  assert.deepEqual([again.failed, again.deployed, again.looks], [false, false, 0]);

  fs.writeFileSync(state('bundle'), 'export class FilmRoom { alarm() {} }');
  fs.writeFileSync(state('ends'), '');
  assert.equal((await deploy()).deployed, true);
});

test('a video that is being made is waited for', async () => {
  film({ busyUntil: Date.now() + 60_000, work: '{}', updatedAt: Date.now() });
  fs.writeFileSync(state('ends'), '');
  const { deployed, looks, said } = await deploy();
  assert.equal(deployed, true);
  assert.equal(looks, 2);
  assert.match(said, /Waiting for a video/);
});

test('so is one that rests between two steps, but not one that stopped long ago', async () => {
  film({ work: '{}', updatedAt: Date.now() - 50_000 });
  fs.writeFileSync(state('ends'), '');
  assert.equal((await deploy()).looks, 2);

  fs.rmSync(state('live'));
  const db = new DatabaseSync(state('database'));
  db.exec(`UPDATE paper_films SET work_json = '{}', updated_at = ${Date.now() - 600_000}`);
  db.close();
  assert.equal((await deploy()).looks, 1);
});

test('nothing is deployed when it is unknown whether a video is being made, except with --now', async () => {
  fs.writeFileSync(state('database'), 'broken');
  const { failed, deployed } = await deploy();
  assert.deepEqual([failed, deployed], [true, false]);
  assert.equal((await deploy('--now')).deployed, true);
});
