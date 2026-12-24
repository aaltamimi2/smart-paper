// Deploys dist/ to the dedicated token-gated agent preview Pages project (`smart-paper-preview`)
// using `wrangler.preview.toml` without touching the primary `wrangler.toml`.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('.', import.meta.url)));
const distDir = path.join(root, 'dist');
const previewConfig = path.join(root, 'wrangler.preview.toml');

if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, '_worker.js'))) {
  throw new Error('dist/ or dist/_worker.js missing. Run `npm run build` first.');
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-paper-preview-'));
try {
  fs.copyFileSync(previewConfig, path.join(stageDir, 'wrangler.toml'));
  fs.writeFileSync(path.join(stageDir, 'package.json'), '{"name":"smart-paper-preview","private":true}\n');
  fs.cpSync(distDir, path.join(stageDir, 'dist'), { recursive: true });

  execFileSync(
    'npx',
    ['--yes', 'wrangler@4', 'pages', 'deploy', 'dist', '--project-name', 'smart-paper-preview', '--branch', 'main', '--commit-dirty=true'],
    { cwd: stageDir, stdio: 'inherit', env: process.env }
  );
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
