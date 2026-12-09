import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ROOM_PASSCODE = 'correct horse battery';
process.env.ALLOWED_ORIGINS = 'https://www.example.com, https://example.webflow.io/';
const { POST, OPTIONS, parse, identityOf, seatFor, allow, allowedOrigin, LIMIT } = await import('../api/token.js');

const SITE = 'https://www.example.com';
const PASS = 'correct horse battery';
let n = 0;
function request(body, { origin = SITE, ip = `198.51.100.${++n}`, host = 'tokens.example.net' } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip, host };
  if (origin) headers.origin = origin;
  return new Request('http://localhost/api/token', { method: 'POST', headers, body: JSON.stringify(body) });
}
const join = (extra = {}) => ({ room: 'lobby', name: 'Ana', passcode: PASS, ...extra });

test('a page of the site gets a token with CORS headers, camera and microphone only', async () => {
  const res = await POST(request(join({ room: 'Lobby' })));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { token, seat } = await res.json();
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'lobby');
  assert.equal(claims.name, 'Ana');
  assert.match(claims.sub, /^guest-[0-9a-f-]{36}$/);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal(identityOf('lobby', seat), claims.sub);
});

test('the staging origin from the list is allowed, written with or without a trailing slash', async () => {
  const res = await POST(request(join(), { origin: 'https://example.webflow.io' }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://example.webflow.io');
});

test('other origins and requests without an Origin are refused, without CORS headers', async () => {
  for (const origin of ['https://evil.example', 'https://www.example.com.evil.example', 'null', '']) {
    const res = await POST(request(join(), { origin }));
    assert.equal(res.status, 403, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
});

test('room.html on the token host itself is allowed (the iframe version)', async () => {
  const req = request(join(), { origin: 'https://tokens.example.net', host: 'tokens.example.net' });
  assert.equal(allowedOrigin(req), 'https://tokens.example.net');
  assert.equal((await POST(req)).status, 200);
});

test('preflight: 204 with the allowed methods and headers for the site, 403 for others', async () => {
  const pre = (origin) => new Request('http://localhost/api/token', {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type', host: 'tokens.example.net' },
  });
  const ok = OPTIONS(pre(SITE));
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), SITE);
  assert.match(ok.headers.get('access-control-allow-methods'), /POST/);
  assert.match(ok.headers.get('access-control-allow-headers'), /content-type/);
  assert.equal(ok.headers.get('vary'), 'Origin');
  const no = OPTIONS(pre('https://evil.example'));
  assert.equal(no.status, 403);
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});

test('a wrong or missing passcode answers 401', async () => {
  assert.equal((await POST(request(join({ passcode: 'nope' })))).status, 401);
  assert.equal((await POST(request(join({ passcode: undefined })))).status, 401);
  assert.equal((await POST(request(join({ passcode: 42 })))).status, 401);
});

test('a seat brings back the same identity without the passcode, in its own room only', async () => {
  const first = await (await POST(request(join()))).json();
  const again = await POST(request({ room: 'lobby', name: 'Ana', seat: first.seat }));
  assert.equal(again.status, 200);
  assert.equal(decodeToken((await again.json()).token).claims.sub, decodeToken(first.token).claims.sub);
  const elsewhere = await POST(request({ room: 'other', name: 'Ana', seat: first.seat }));
  assert.equal(elsewhere.status, 400);
});

test('a forged seat is refused', async () => {
  const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.not-the-mac`;
  assert.equal(identityOf('lobby', forged), null);
  assert.equal((await POST(request({ room: 'lobby', name: 'Ana', seat: forged }))).status, 400);
  const other = seatFor('elsewhere', `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`);
  assert.equal(identityOf('lobby', other), null);
});

test('room and name are checked', async () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: '../admin', name: 'x' }).error);
  assert.ok(parse({ room: 'lobby', name: '' }).error);
  assert.ok(parse({ room: 'lobby', name: 'x'.repeat(41) }).error);
  assert.ok(parse({ room: 'lobby', name: 'a\nb' }).error);
  assert.ok(parse(null).error);
  assert.equal((await POST(request(join({ room: 'no spaces' })))).status, 400);
});

test('each IP address gets LIMIT requests a minute', async () => {
  const ip = '192.0.2.77';
  for (let i = 0; i < LIMIT; i++) assert.equal((await POST(request(join(), { ip }))).status, 200);
  const res = await POST(request(join(), { ip }));
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE, 'the page can read why');
  const t = 1_000_000;
  for (let i = 0; i < LIMIT; i++) assert.ok(allow('192.0.2.78', t));
  assert.ok(!allow('192.0.2.78', t));
  assert.ok(allow('192.0.2.78', t + 60_001));
});

test('without the secret or with a short passcode it answers 500 and says what to set', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.PURPLEUME_API_SECRET;
    let res = await POST(request(join()));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
    process.env.PURPLEUME_API_SECRET = saved.PURPLEUME_API_SECRET;
    process.env.ROOM_PASSCODE = 'short';
    res = await POST(request(join({ passcode: 'short' })));
    assert.equal(res.status, 500);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved.PURPLEUME_API_SECRET;
    process.env.ROOM_PASSCODE = saved.ROOM_PASSCODE;
  }
});
