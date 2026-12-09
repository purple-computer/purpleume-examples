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
    env: { ...process.env, PURPLEUME_API_SECRET: SECRET, PORT: String(PORT), TRUST_PROXY: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  // The server prints a line once it listens.
  await once(server.stdout, 'data');
});

after(() => server.kill());

test('serves the page, its module and /healthz, and nothing else from the folder', async () => {
  for (const [path, type] of [['/', 'text/html'], ['/index.html', 'text/html'], ['/moderation.js', 'text/javascript'], ['/healthz', 'text/plain']]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), new RegExp(type), path);
  }
  for (const path of ['/server.mjs', '/api/token.js', '/.env', '/package.json', '/public/index.html']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});

test('the page never contains the secret', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.ok(!html.includes(SECRET));
  assert.ok(!html.includes('pum_sk_'));
});

test('POST /api/token answers a token; other methods and bad input are refused', async () => {
  const res = await fetch(`${base}/api/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: 'lobby', name: 'Ana' }) });
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.match(claims.room, /lobby$/);
  assert.equal((await fetch(`${base}/api/token`)).status, 405);
  const bad = await fetch(`${base}/api/token`, { method: 'POST', body: JSON.stringify({ room: '../x', name: 'Ana' }) });
  assert.equal(bad.status, 400);
  const big = await fetch(`${base}/api/token`, { method: 'POST', body: 'x'.repeat(20_000) });
  assert.equal(big.status, 413);
});
