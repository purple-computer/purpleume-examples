// Starts server.mjs as `npm start` would and checks what it answers.
// Tokens are signed locally, so a made-up secret of the right shape is enough.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { decodeToken } from '@purpleume/server';

const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const PORT = 31000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PURPLEUME_API_SECRET: SECRET, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  // The server prints a line once it listens.
  await once(server.stdout, 'data');
});

after(() => server.kill());

test('serves the page, its script and the browser SDK', async () => {
  for (const [path, type] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css'], ['/rtc.js', 'text/javascript'], ['/favicon.svg', 'image/svg']]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), new RegExp(type), path);
  }
  // Browsers ask for this one on their own; it must not be an error in the console.
  assert.equal((await fetch(`${base}/favicon.ico`)).status, 204);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('/token gives a token for the quickstart room with camera and microphone only', async () => {
  const res = await fetch(`${base}/token?identity=ana`);
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'quickstart');
  assert.equal(claims.sub, 'ana');
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.equal(claims.grants.message, false);
  assert.ok(claims.exp - claims.iat <= 600);
});

test('/token refuses a request that came through a proxy', async () => {
  const res = await fetch(`${base}/token?identity=ana`, { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(res.status, 403);
});

test('/token refuses an identity the SDK does not accept', async () => {
  const res = await fetch(`${base}/token?identity=`);
  assert.equal(res.status, 400);
});

test('a port that is taken gives a message that says what to do', async () => {
  const second = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PURPLEUME_API_SECRET: SECRET, PORT: String(PORT) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let err = '';
  second.stderr.on('data', (d) => { err += d; });
  const [code] = await once(second, 'exit');
  assert.equal(code, 1);
  assert.match(err, new RegExp(`Port ${PORT} is already in use \\(EADDRINUSE\\)`));
  assert.match(err, /PORT=/);
});
