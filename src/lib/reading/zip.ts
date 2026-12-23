/** The files inside a zip archive, unpacked only when asked for. Word documents are zip archives. */
export interface ZipFiles {
  names: string[];
  read(name: string): Promise<Uint8Array | null>;
}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;

/** Null when the bytes are not a zip archive */
export function openZip(bytes: Uint8Array): ZipFiles | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The directory is at the end, before a comment of at most 64 KB
  let end = bytes.length - 22;
  const stop = Math.max(0, end - 0xffff);
  while (end >= stop && view.getUint32(end, true) !== END_OF_DIRECTORY) end--;
  if (end < stop || end < 0) return null;

  const entries = new Map<string, { method: number; size: number; header: number }>();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count && at + 46 <= bytes.length && view.getUint32(at, true) === DIRECTORY_ENTRY; i++) {
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name.replace(/\\/g, '/'), { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), header: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }

  return {
    names: [...entries.keys()],
    async read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const start = entry.header + 30 + view.getUint16(entry.header + 26, true) + view.getUint16(entry.header + 28, true);
      const packed = bytes.slice(start, start + entry.size);
      if (entry.method === 0) return packed;
      if (entry.method !== 8) throw new Error('This Word file is packed in a way that is not supported.');
      const unpacked = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(unpacked).arrayBuffer());
    },
  };
}
