import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { noteSources } from './scripts/sources.mjs';

/** Large parts that must stay out of the first download */
const LATER = ['node_modules/katex/', 'node_modules/pdfjs-dist/', 'src/components/reader/ReaderView.tsx'];

/** Stops a build whose first download has one of those parts in it, and shows the imports that lead there. */
function lightFirstLoad(): Plugin {
  return {
    name: 'light-first-load',
    apply: 'build',
    buildEnd(error) {
      if (error) return;
      const cameFrom = new Map<string, string | null>();
      const queue: string[] = [];
      const add = (id: string, from: string | null) => {
        if (cameFrom.has(id) || id.includes('.css')) return;
        cameFrom.set(id, from);
        queue.push(id);
      };
      for (const id of this.getModuleIds()) if (this.getModuleInfo(id)?.isEntry) add(id, null);
      for (const id of queue) {
        if (LATER.some((part) => id.includes(part))) {
          const chain: string[] = [];
          for (let at: string | null = id; at; at = cameFrom.get(at) ?? null) chain.unshift(at.replace(/.*\/(?=src\/|node_modules\/)/, ''));
          this.error(`The first download would be too large, through these imports: ${chain.join(' > ')}. Load one of them through src/parts.tsx instead.`);
        }
        for (const next of this.getModuleInfo(id)?.importedIds ?? []) add(next, id);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), lightFirstLoad(), noteSources()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  optimizeDeps: {
    include: ['pdfjs-dist'],
  },
});
