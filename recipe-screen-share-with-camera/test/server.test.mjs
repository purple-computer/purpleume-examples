import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Starts server.mjs on a free port with a made-up secret of the right shape:
// tokens are signed locally, nothing is sent to purpleUMe.
let child;
let base;
before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, PRESENTER_PASSCODE: 'correct horse battery' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  base = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/http:\/\/localhost:(\d+)/);
      if (m) resolve(`http://127.0.0.1:${m[1]}`);
    });
    child.on('exit', (code) => reject(new Error(`server.mjs exited with ${code}`)));
  });
});
after(() => child?.kill());

test('GET /healthz answers 200', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
});

test('serves the page and its script, and nothing else from the folder', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /@purpleume\/rtc@0\.1\.0-beta\.3/);
  assert.doesNotMatch(html, /pum_sk_/);
  const js = await fetch(`${base}/layout.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  for (const path of ['/server.mjs', '/api/token.js', '/package.json', '/.env', '/../server.mjs']) {
    assert.equal((await fetch(`${base}${path}`)).status, 404, path);
  }
});

test('/api/token takes POST only, and mints for a valid request', async () => {
  const get = await fetch(`${base}/api/token`);
  assert.equal(get.status, 405);
  const res = await fetch(`${base}/api/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room: 'lobby', name: 'Ana' }),
  });
  assert.equal(res.status, 200);
  assert.match((await res.json()).token, /^ey/);
  const big = await fetch(`${base}/api/token`, { method: 'POST', body: 'x'.repeat(20_000) });
  assert.equal(big.status, 413);
});
