// Starts server.mjs as `npm start` would and checks what it serves.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const PORT = 34000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, HOST_PASSCODE: 'host passcode 123', PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(server.stdout, 'data');
});
after(() => server.kill());

test('serves the pages, the player module and /healthz', async () => {
  for (const path of ['/', '/camera.html', '/whep-player.js', '/style.css', '/healthz']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  const module = await fetch(`${base}/whep-player.js`);
  assert.match(module.headers.get('content-type'), /javascript/);
  assert.equal(module.headers.get('access-control-allow-origin'), '*');
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('routes the token functions by method', async () => {
  assert.equal((await fetch(`${base}/api/viewer-token`)).status, 200);
  assert.equal((await fetch(`${base}/api/viewer-token`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/api/camera-token`)).status, 405);
  const res = await fetch(`${base}/api/camera-token`, { method: 'POST', body: JSON.stringify({ passcode: 'nope' }) });
  assert.equal(res.status, 401);
  const big = await fetch(`${base}/api/camera-token`, { method: 'POST', body: 'x'.repeat(10_000) }).catch(() => null);
  assert.ok(!big || big.status === 413);
});
