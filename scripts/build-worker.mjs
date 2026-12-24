import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGuide } from './film-guide.mjs';

const root = path.dirname(fileURLToPath(new URL('.', import.meta.url)));
const distDir = path.join(root, 'dist');
if (!fs.existsSync(distDir)) {
  throw new Error('dist/ does not exist. Run vite build first.');
}

writeGuide();

await build({
  entryPoints: [path.join(root, 'cloudflare', 'worker.js')],
  outfile: path.join(distDir, '_worker.js'),
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  conditions: ['workerd', 'worker', 'browser', 'module', 'import'],
  mainFields: ['module', 'main'],
  external: ['node:*'],
  minify: false,
  sourcemap: false,
});

console.log('Built dist/_worker.js');
