// Tells whether the build in dist/ was made from the files as they are now. Vite notes their hash in it.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const NOTE = '.sources';
/** All that the browser's part of the app is made of. The tests run the worker from its own files, not from dist/. */
const SOURCES = ['index.html', 'src', 'public', 'server', 'vite.config.ts', 'package.json', 'bun.lock'];

function filesIn(place) {
  if (!fs.statSync(path.join(ROOT, place)).isDirectory()) return [place];
  return fs.readdirSync(path.join(ROOT, place)).sort().flatMap((name) => filesIn(path.join(place, name)));
}

function hashSources() {
  const hash = createHash('sha1');
  for (const file of SOURCES.flatMap(filesIn)) {
    if (/\.test\.[jt]s$/.test(file)) continue;
    const content = fs.readFileSync(path.join(ROOT, file));
    hash.update(`${file} ${content.length} `).update(content);
  }
  return hash.digest('hex');
}

export function isBuildCurrent() {
  const note = path.join(ROOT, 'dist', NOTE);
  return fs.existsSync(note) && fs.readFileSync(note, 'utf8') === hashSources();
}

/** @returns {import('vite').Plugin} */
export function noteSources() {
  let hash = '';
  return {
    name: 'note-sources',
    apply: 'build',
    // Before anything is read, so that a file changed during the build makes it an old one
    buildStart: () => {
      hash = hashSources();
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: NOTE, source: hash });
    },
  };
}
