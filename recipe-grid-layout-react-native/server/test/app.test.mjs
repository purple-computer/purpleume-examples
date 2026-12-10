import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { app } from '../app.mjs';

let server;
let base;
before(async () => {
  server = app();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('GET /healthz answers 200', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('GET /api/token is refused, other paths are 404', async () => {
  assert.equal((await fetch(`${base}/api/token`)).status, 405);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('POST /api/token reaches the function', async () => {
  const res = await fetch(`${base}/api/token`, { method: 'POST', body: '{}' });
  // 500 without the variables, 401 with them and no passcode: never a token.
  assert.ok([401, 500].includes(res.status));
});
