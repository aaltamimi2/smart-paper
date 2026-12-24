// Builds the app and runs its browser tests, all of them or the files named: npm run test:browser -- spot pausing
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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

fs.rmSync(path.join(folder, '.failures'), { recursive: true, force: true });
run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn']);
// The tests mostly wait for a voice, so more files run at once than there are cores
run(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', '--test-force-exit', '--test-reporter=spec', '--test-concurrency=4', ...chosen.map((f) => path.join(folder, f))]);
