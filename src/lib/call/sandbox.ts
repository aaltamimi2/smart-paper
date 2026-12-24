// Runs calculations that the model wrote. They can come to rest on text from outside papers, so they get no
// network, no page and no access to the library: a worker, inside a frame that belongs to no site.

const TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 8000;

const POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:";

const WORKER = `
const lines = [];
const show = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v, (k, x) => typeof x === 'number' && !Number.isFinite(x) ? String(x) : ArrayBuffer.isView(x) ? Array.from(x) : x); } catch { return String(v); } })() ?? String(v);
const print = (...a) => { lines.push(a.map(show).join(' ')); };
self.console = { log: print, info: print, warn: print, error: print, table: print };
self.onmessage = async (e) => {
  try {
    const run = new (Object.getPrototypeOf(async function () {}).constructor)('print', e.data);
    const value = await run(print);
    if (value !== undefined) print(value);
    self.postMessage({ ok: true, output: lines.join('\\n') });
  } catch (err) {
    self.postMessage({ ok: false, output: lines.concat(String(err)).join('\\n') });
  }
};`;

const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
addEventListener('message', (e) => {
  const [port] = e.ports;
  try {
    const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(WORKER).replaceAll('<', '\\u003c')}], { type: 'text/javascript' })));
    worker.onmessage = (m) => port.postMessage(m.data);
    worker.onerror = (m) => { m.preventDefault(); port.postMessage({ ok: false, output: m.message || 'It could not be started.' }); };
    worker.postMessage(e.data);
  } catch (err) { port.postMessage({ ok: false, output: String(err) }); }
}, { once: true });
</script>`;

export interface RunResult {
  ok: boolean;
  output: string;
}

/** Runs JavaScript and gives back what it printed or returned. */
export function runCode(code: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    frame.hidden = true;
    frame.srcdoc = FRAME;
    const channel = new MessageChannel();
    const finish = (result: RunResult) => {
      window.clearTimeout(limit);
      channel.port1.close();
      // Taking the frame away ends its worker, also in the middle of an endless loop
      frame.remove();
      const { output } = result;
      resolve({ ...result, output: output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n… (cut off)` : output });
    };
    const limit = window.setTimeout(
      () => finish({ ok: false, output: `It was stopped after ${TIMEOUT_MS / 1000} seconds.` }),
      TIMEOUT_MS
    );
    channel.port1.onmessage = (e: MessageEvent<RunResult>) => finish({ ok: Boolean(e.data?.ok), output: String(e.data?.output ?? '') });
    frame.onload = () => frame.contentWindow?.postMessage(code, '*', [channel.port2]);
    document.body.appendChild(frame);
  });
}
