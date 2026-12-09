// Starts server.mjs as `npm start` would and checks what it answers, then the
// stream key that `npm run key` prints. Tokens are signed locally, so a
// made-up secret of the right shape is enough.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';

import { decodeToken } from '@purpleume/server';

const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const PORT = 32000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
const cwd = new URL('..', import.meta.url);
const env = { ...process.env, PURPLEUME_API_SECRET: SECRET, PORT: String(PORT) };
let server;

before(async () => {
  server = spawn(process.execPath, ['server.mjs'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
  // The server prints a line once it listens.
  await once(server.stdout, 'data');
});

after(() => server.kill());

test('serves the viewer page, its script and the browser SDK', async () => {
  for (const path of ['/', '/app.js', '/style.css', '/rtc.js']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('/token gives a viewer token that can watch but not publish', async () => {
  const res = await fetch(`${base}/token?viewer=ana`);
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'broadcast');
  assert.equal(claims.sub, 'viewer-ana');
  assert.equal(claims.grants.publish, false);
  assert.equal(claims.grants.subscribe, true);
});

test('/token refuses a request that came through a proxy', async () => {
  const res = await fetch(`${base}/token?viewer=ana`, { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(res.status, 403);
});

test('the stream key publishes as "studio" and watches nothing', () => {
  const out = execFileSync(process.execPath, ['stream-key.mjs'], { cwd, env, encoding: 'utf8' });
  assert.match(out, /Server:\s+https:\/\/global\.rtc\.purpleume\.com\/whip/);
  const token = out.match(/Bearer Token: (\S+)/)[1];
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'broadcast');
  assert.equal(claims.sub, 'studio');
  assert.equal(claims.grants.publish, true);
  assert.equal(claims.grants.subscribe, false);
  assert.ok(claims.exp - claims.iat <= 24 * 3600);
});
