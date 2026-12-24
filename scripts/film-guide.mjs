// Copies the guides for films from cloudflare/film-guide/*.md to cloudflare/filmGuide.js, since neither the worker
// nor the tests can load Markdown. `npm run build` does it too.
import fs from 'node:fs';

const folder = new URL('../cloudflare/film-guide/', import.meta.url);

export function guideAsCode() {
  const names = fs.readdirSync(folder).filter((name) => name.endsWith('.md') && name !== 'README.md');
  const entries = names.sort().map((name) => `  ${name.slice(0, -3)}: ${JSON.stringify(fs.readFileSync(new URL(name, folder), 'utf8').trim())},`);
  return `// Made from film-guide/*.md by \`npm run film:guide\`. Change the guides there.\nexport const GUIDE = {\n${entries.join('\n')}\n};\n`;
}

export const writeGuide = () => fs.writeFileSync(new URL('../filmGuide.js', folder), guideAsCode());

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) writeGuide();
