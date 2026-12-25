import { build } from 'esbuild';
import path from 'node:path';

// Some modules listen for the page being left as soon as they are loaded
globalThis.document ??= new EventTarget();
globalThis.window ??= new EventTarget();

/**
 * What modules of the app export, by their paths in src/. Node itself can't load most of them, because their imports
 * have no file endings and their classes use more than types.
 */
export async function appModules(...paths) {
  const { outputFiles } = await build({
    stdin: { contents: paths.map((p) => `export * from './${p}';`).join('\n'), resolveDir: path.resolve(import.meta.dirname, '../../src') },
    bundle: true,
    write: false,
    format: 'esm',
    logLevel: 'silent',
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}
