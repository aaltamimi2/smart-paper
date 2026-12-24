/* Fonts for PDFs that name Times, Helvetica, Courier or Symbol without bringing them along. Without these
   the letters of such a PDF are missing from the pictures of its tables and figures. Each is loaded when needed. */

const files = import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true });
const addresses = new Map(Object.entries(files).map(([path, url]) => [path.split('/').pop() ?? path, url]));

/** What PDF.js calls for the fonts that every reader is expected to have */
export class StandardFonts {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = addresses.get(filename);
    const answer = url ? await fetch(url) : null;
    if (!answer?.ok) throw new Error(`The font ${filename} could not be loaded.`);
    return new Uint8Array(await answer.arrayBuffer());
  }
}
