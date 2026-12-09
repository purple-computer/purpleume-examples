// The token functions, called as Vercel calls them. Tokens are signed
// locally, so a made-up secret of the right shape is enough: nothing is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode 123';
process.env.ROOM = 'stage-test';
process.env.ALLOWED_ORIGINS = 'https://www.example.com, https://example.webflow.io/';

const viewer = await import('../api/viewer-token.js');
const camera = await import('../api/camera-token.js');
const { limiter } = await import('../lib/common.js');

let n = 0;
function get(headers = {}, ip = `198.51.100.${++n}`) {
  return new Request('http://player.test/api/viewer-token', {
    headers: { host: 'player.test', 'x-forwarded-for': ip, ...headers },
  });
}
function post(body, ip = `203.0.113.${++n}`) {
  return new Request('http://player.test/api/camera-token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

test('a viewer token watches the server room and nothing else', async () => {
  const res = viewer.GET(get());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'stage-test');
  assert.match(claims.sub, /^viewer-[0-9a-f]{12}$/);
  assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: false });
  assert.ok(claims.exp - claims.iat <= 120);
});

test('every viewer gets its own identity (WHEP allows one session per identity)', async () => {
  const a = decodeToken((await viewer.GET(get()).json()).token).claims.sub;
  const b = decodeToken((await viewer.GET(get()).json()).token).claims.sub;
  assert.notEqual(a, b);
});

test('the page cannot choose the room', async () => {
  const req = new Request('http://player.test/api/viewer-token?room=other', { headers: { host: 'player.test' } });
  assert.equal(decodeToken((await viewer.GET(req).json()).token).claims.room, 'stage-test');
});

test('other sites need to be in ALLOWED_ORIGINS', async () => {
  const ok = viewer.GET(get({ origin: 'https://example.webflow.io' }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://example.webflow.io');
  assert.equal(viewer.GET(get({ origin: 'https://evil.example' })).status, 403);
  assert.equal(viewer.GET(get({ origin: 'not a url' })).status, 403);
  // The same site sends its own origin on some requests: allowed without a list entry.
  const same = viewer.GET(get({ origin: 'http://player.test' }));
  assert.equal(same.status, 200);
  assert.equal(same.headers.get('access-control-allow-origin'), null);

  const pre = viewer.OPTIONS(get({ origin: 'https://www.example.com' }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-methods'), 'GET');
  assert.equal(viewer.OPTIONS(get({ origin: 'https://evil.example' })).status, 403);
});

test('the viewer token URL limits requests per IP address', () => {
  const ip = '192.0.2.50';
  let last;
  for (let i = 0; i < 21; i++) last = viewer.GET(get({}, ip));
  assert.equal(last.status, 429);
  const allow = limiter(2);
  assert.ok(allow('x', 0) && allow('x', 0));
  assert.ok(!allow('x', 0));
  assert.ok(allow('x', 60_001), 'a new window starts after a minute');
});

test('the camera token needs the host passcode and publishes camera and microphone only', async () => {
  assert.equal((await camera.POST(post({ passcode: 'wrong' }))).status, 401);
  assert.equal((await camera.POST(post({}))).status, 401);
  assert.equal((await camera.POST(new Request('http://x/', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.200' }, body: 'nope' }))).status, 401);
  const res = await camera.POST(post({ passcode: 'host passcode 123' }));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'stage-test');
  assert.equal(claims.sub, 'camera');
  assert.deepEqual(claims.grants, { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false });
  assert.ok(camera.samePasscode('abc', 'abc'));
  assert.ok(!camera.samePasscode('abc', ''));
  assert.ok(!camera.samePasscode(undefined, 'abc'));
});

test('five passcode guesses a minute per IP address', async () => {
  const ip = '192.0.2.60';
  for (let i = 0; i < 5; i++) assert.equal((await camera.POST(post({ passcode: 'guess' }, ip))).status, 401);
  assert.equal((await camera.POST(post({ passcode: 'host passcode 123' }, ip))).status, 429);
});

test('without the secret both answer 500 and say what to set', async () => {
  const saved = process.env.PURPLEUME_API_SECRET;
  delete process.env.PURPLEUME_API_SECRET;
  try {
    const v = viewer.GET(get());
    assert.equal(v.status, 500);
    assert.match((await v.json()).error, /PURPLEUME_API_SECRET/);
    assert.equal((await camera.POST(post({ passcode: 'host passcode 123' }))).status, 500);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved;
  }
});

test('a short HOST_PASSCODE turns the camera token off', async () => {
  const saved = process.env.HOST_PASSCODE;
  process.env.HOST_PASSCODE = 'short';
  try {
    assert.equal((await camera.POST(post({ passcode: 'short' }))).status, 500);
  } finally {
    process.env.HOST_PASSCODE = saved;
  }
});
