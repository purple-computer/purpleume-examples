// Starts server.mjs as `npm start` would and checks what it answers.
// Tokens are signed locally, so a made-up secret of the right shape is enough.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { decodeToken } from '@purpleume/server';

const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const PORT = 33000 + Math.floor(Math.random() * 1000);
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

test('serves the viewer page, the camera page and the browser SDK', async () => {
  for (const path of ['/', '/viewer.js', '/camera', '/camera.js', '/style.css', '/rtc.js']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('each viewer gets its own identity, can watch only, and the WHEP URL of the token region', async () => {
  const a = await (await fetch(`${base}/viewer-token`)).json();
  const b = await (await fetch(`${base}/viewer-token`)).json();
  assert.equal(a.whepUrl, 'https://global.rtc.purpleume.com/whep');
  const ca = decodeToken(a.token).claims;
  const cb = decodeToken(b.token).claims;
  assert.equal(ca.room, 'whep-demo');
  assert.match(ca.sub, /^viewer-[0-9a-f]{12}$/);
  assert.notEqual(ca.sub, cb.sub);
  assert.equal(ca.grants.publish, false);
  assert.equal(ca.grants.subscribe, true);
});

test('the camera token publishes camera and microphone and watches nothing', async () => {
  const { token } = await (await fetch(`${base}/camera-token`)).json();
  const { claims } = decodeToken(token);
  assert.equal(claims.sub, 'camera');
  assert.equal(claims.grants.publish, true);
  assert.equal(claims.grants.subscribe, false);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
});

test('the token endpoints refuse a request that came through a proxy', async () => {
  for (const path of ['/viewer-token', '/camera-token']) {
    const res = await fetch(base + path, { headers: { 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(res.status, 403, path);
  }
});
