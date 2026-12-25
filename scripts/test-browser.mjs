// Builds the app if it has changed and runs its browser tests, all of them or the files named: npm run test:browser -- spot pausing
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { run as runTests } from 'node:test';
import { spec } from 'node:test/reporters';
import { isBuildCurrent } from './sources.mjs';

/**
 * How many seconds each file takes on GitHub's machines (December 2026). They only decide which files share a machine
 * there and which go first, so rough is fine: a file that isn't here counts as an average one.
 */
const SECONDS = {
  pausing: 43, calls: 38, spot: 38, film: 35, notes: 33, moving: 31, stuck: 30, queue: 29, elsewhere: 29, playbar: 27,
  voices: 21, margin: 16, arriving: 16, labs: 16, pages: 15, projects: 15, readAgain: 13, speed: 12, silent: 12, trouble: 11,
  phoneVideo: 10, sorting: 9, adding: 8, callCopies: 8, chat: 7, agentNotes: 7, switching: 7, theater: 7, opening: 6,
  research: 6, nosignal: 5, equations: 3, contents: 3, finished: 3,
};
const AVERAGE = 17;

// The tests mostly wait for a voice, so many more run at once than there are cores. With 60 at once on GitHub's four
// cores the pages opened so slowly that some tests failed; with 24 none did. The more of them belong to one file, the
// sooner the longest files are done, which is what a run on several machines waits for. One machine is done sooner
// with more files at once, since a file with few tests doesn't use its share.
const FILES_TOGETHER = process.env.SHARD ? 2 : 4;
const TESTS_TOGETHER = 24;

const root = path.resolve(import.meta.dirname, '..');
const folder = path.join(root, 'test/browser');
const names = process.argv.slice(2);
const files = fs.readdirSync(folder).filter((f) => f.endsWith('.test.js'));
const chosen = names.length ? names.map((n) => `${n}.test.js`) : files;
const missing = chosen.filter((f) => !files.includes(f));
if (missing.length) {
  console.error(`No ${missing.join(', ')} in test/browser. There are: ${files.map((f) => f.replace('.test.js', '')).join(', ')}`);
  process.exit(1);
}

function run(command, args) {
  const { status } = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

/**
 * The files to run here, the longest first. GitHub runs them on several machines, SHARD being 1/2 on the first of two.
 * Each machine has as many lanes as it runs files at once, and each file goes to the lane that is free first.
 */
function share(all) {
  const seconds = (file) => SECONDS[file.replace('.test.js', '')] ?? AVERAGE;
  const sorted = [...all].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));
  if (!process.env.SHARD) return sorted;
  const [mine, count] = process.env.SHARD.split('/').map(Number);
  const lanes = Array.from({ length: count * FILES_TOGETHER }, (_, i) => ({ machine: (i % count) + 1, busy: 0 }));
  return sorted.filter((file) => {
    const lane = lanes.reduce((first, l) => (l.busy < first.busy ? l : first));
    lane.busy += seconds(file);
    return lane.machine === mine;
  });
}

fs.rmSync(path.join(folder, '.failures'), { recursive: true, force: true });
if (!isBuildCurrent()) run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn']);
// From here on the files may change. The tests go on with this build.
process.env.BUILD_IS_CURRENT = '1';

// Node's own command would sort the files by name. The longest go first here, so that none of them is left for the end.
process.env.TOGETHER ||= String(TESTS_TOGETHER / Math.min(FILES_TOGETHER, chosen.length));
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --disable-warning=ExperimentalWarning`;
runTests({ files: share(chosen).map((f) => path.join(folder, f)), concurrency: FILES_TOGETHER, forceExit: true })
  .on('test:fail', () => { process.exitCode = 1; })
  .compose(new spec())
  .pipe(process.stdout);
