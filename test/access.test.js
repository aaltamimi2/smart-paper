// Runs the real server against a stand-in for the Firebase Auth emulator, which lets the test
// sign in as any account without real credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { projectId } = JSON.parse(
  fs.readFileSync(new URL('../firebase-applet-config.json', import.meta.url), 'utf8')
);
const OWNER = 'owner@example.com';
const PROTECTED = [
  ['GET', '/api/auth/check'],
  ['POST', '/api/fetch-arxiv'],
  ['POST', '/api/fetch-open-paper'],
  ['POST', '/api/suggestions'],
  ['POST', '/api/papers/enrich'],
  ['POST', '/api/papers/compile'],
  ['POST', '/api/tts/elevenlabs'],
  ['POST', '/api/ask'],
  ['POST', '/api/route-added-later'],
];

let emulator;
const children = [];

function tokenFor(email, emailVerified = true) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'test-uid',
    iat: now - 10,
    auth_time: now - 10,
    exp: now + 3600,
    email,
    email_verified: emailVerified,
  };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer(env) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      ELEVENLABS_API_KEY: '',
      ...env,
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => String(chunk).includes('listening') && resolve());
    child.once('exit', (code) => reject(new Error(`server exited early (${code})`)));
  });
  return `http://127.0.0.1:${port}`;
}

function call(base, method, path, token, body = '{}') {
  return fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: method === 'POST' ? body : undefined,
  });
}

let locked;
let unconfigured;
let emulated;

before(async () => {
  emulator = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ users: [{ localId: 'test-uid', validSince: '0' }] }));
  });
  await new Promise((resolve) => emulator.listen(0, '127.0.0.1', resolve));
  emulated = { FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${emulator.address().port}` };
  // Mixed case and spaces check that the configured value is normalized.
  locked = await startServer({ ...emulated, ALLOWED_EMAILS: ' Owner@Example.com ' });
  unconfigured = await startServer({ ...emulated, ALLOWED_EMAILS: '' });
});

after(() => {
  children.forEach((child) => child.kill());
  emulator.close();
});

test('health check stays public', async () => {
  assert.equal((await call(locked, 'GET', '/api/health')).status, 200);
});

test('every other API path refuses strangers', async () => {
  for (const [method, path] of PROTECTED) {
    assert.equal((await call(locked, method, path)).status, 401, `${path} signed out`);
    assert.equal(
      (await call(locked, method, path, tokenFor('stranger@example.com'))).status,
      403,
      `${path} other account`
    );
    assert.equal(
      (await call(locked, method, path, tokenFor(OWNER, false))).status,
      403,
      `${path} unverified email`
    );
  }
});

test('the owner reaches the endpoints', async () => {
  const token = tokenFor(OWNER);
  assert.equal((await call(locked, 'GET', '/api/auth/check', token)).status, 200);
  // 400 comes from each handler, for the empty body or the missing key, so the request got through.
  for (const [method, path] of PROTECTED.slice(1, -1)) {
    assert.equal((await call(locked, method, path, token)).status, 400, path);
  }
});

test('strangers are refused before the body is read', async () => {
  assert.equal((await call(locked, 'POST', '/api/ask', null, '{not json')).status, 401);
});

test('a server with no owner configured refuses everyone', async () => {
  const resp = await call(unconfigured, 'GET', '/api/auth/check', tokenFor(OWNER));
  assert.equal(resp.status, 503);
  assert.equal((await resp.json()).code, 'OWNER_NOT_CONFIGURED');
});

test('unsigned tokens fail without the emulator', async () => {
  const real = await startServer({ FIREBASE_AUTH_EMULATOR_HOST: '', ALLOWED_EMAILS: OWNER });
  assert.equal((await call(real, 'GET', '/api/auth/check', tokenFor(OWNER))).status, 401);
});

test('semicolon-separated ALLOWED_EMAILS allows each configured account', async () => {
  const multi = await startServer({
    ...emulated,
    ALLOWED_EMAILS: `${OWNER}; second@wisc.edu`,
  });
  assert.equal((await call(multi, 'GET', '/api/auth/check', tokenFor(OWNER))).status, 200);
  assert.equal((await call(multi, 'GET', '/api/auth/check', tokenFor('second@wisc.edu'))).status, 200);
  assert.equal((await call(multi, 'GET', '/api/auth/check', tokenFor('stranger@example.com'))).status, 403);
});
