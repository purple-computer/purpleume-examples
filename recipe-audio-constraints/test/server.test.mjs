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

test('serves the page, its module and /healthz, and nothing else', async () => {
  for (const [path, type] of [['/', 'text/html'], ['/constraints.js', 'text/javascript'], ['/healthz', 'text/plain']]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), new RegExp(type), path);
  }
  for (const path of ['/server.mjs', '/api/token.js', '/package.json', '/.env', '/nope']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});

test('POST /api/token answers a token for the room of this sample', async () => {
  const res = await fetch(`${base}/api/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room: 'lobby', name: 'Ana' }),
  });
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'audio-lobby');
});

test('GET /api/token is refused, and so is a bad room', async () => {
  assert.equal((await fetch(`${base}/api/token`)).status, 405);
  const res = await fetch(`${base}/api/token`, { method: 'POST', body: JSON.stringify({ room: '../x', name: 'Ana' }) });
  assert.equal(res.status, 400);
});
