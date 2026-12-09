import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse, identityOf, seatFor, allow, LIMIT, hostPasscode } = await import('../api/token.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

test('mints a token for the room, with a server-made identity and the grants of this recipe', async () => {
  const res = await POST(request({ room: 'Lobby', name: 'Ana' }));
  assert.equal(res.status, 200);
  const { token, seat } = await res.json();
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'spotlight-lobby');
  assert.equal(claims.name, 'Ana');
  assert.match(claims.sub, /^guest-[0-9a-f-]{36}$/);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone', 'screen']);
  // Guests receive the spotlight message but cannot send one.
  assert.equal(claims.grants.message, false);
  assert.equal((await POST(request({ room: 'lobby', name: 'Ana' })).then((r) => r.json())).host, false);
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal(identityOf('spotlight-lobby', seat), claims.sub);
});

test('a seat brings back the same identity, in its own room only', async () => {
  const first = await (await POST(request({ room: 'lobby', name: 'Ana' }))).json();
  const again = await (await POST(request({ room: 'lobby', name: 'Ana', seat: first.seat }))).json();
  assert.equal(decodeToken(again.token).claims.sub, decodeToken(first.token).claims.sub);

  const elsewhere = await POST(request({ room: 'other', name: 'Ana', seat: first.seat }));
  assert.equal(elsewhere.status, 400);
});

test('a forged seat is refused', async () => {
  const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.not-the-mac`;
  assert.equal(identityOf('spotlight-lobby', forged), null);
  const res = await POST(request({ room: 'lobby', name: 'Ana', seat: forged }));
  assert.equal(res.status, 400);
  // A seat for another identity of the right shape, with a mac of another room.
  const other = seatFor('spotlight-elsewhere', `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`);
  assert.equal(identityOf('spotlight-lobby', other), null);
});

test('the host passcode gives a host identity; a wrong one is refused', async () => {
  process.env.HOST_PASSCODE = 'correct-horse-battery';
  try {
    const res = await POST(request({ room: 'lobby', name: 'Ana', passcode: 'correct-horse-battery' }));
    assert.equal(res.status, 200);
    const { token, seat } = await res.json();
    const { claims } = decodeToken(token);
    assert.match(claims.sub, /^host-[0-9a-f-]{36}$/);
    // Hosts may send room messages: that is the spotlight for everyone.
    assert.equal(claims.grants.message, true);
    // The seat brings the host back as the host, without the passcode.
    const again = await (await POST(request({ room: 'lobby', name: 'Ana', seat }))).json();
    assert.equal(decodeToken(again.token).claims.sub, claims.sub);
    assert.equal(decodeToken(again.token).claims.grants.message, true);

    assert.equal((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'wrong' }))).status, 403);
    // An empty passcode field means a guest.
    const guest = await (await POST(request({ room: 'lobby', name: 'Ana', passcode: '' }))).json();
    assert.match(decodeToken(guest.token).claims.sub, /^guest-/);
  } finally {
    delete process.env.HOST_PASSCODE;
  }
});

test('without HOST_PASSCODE, or with a short one, nobody becomes a host', async () => {
  delete process.env.HOST_PASSCODE;
  assert.equal((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'anything' }))).status, 403);
  process.env.HOST_PASSCODE = 'short';
  try {
    assert.equal(hostPasscode(), null);
    assert.equal((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'short' }))).status, 403);
  } finally {
    delete process.env.HOST_PASSCODE;
  }
});

test('room and name are checked', () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: 'has space', name: 'x' }).error);
  assert.ok(parse({ room: '../admin', name: 'x' }).error);
  assert.ok(parse({ room: 'lobby', name: '' }).error);
  assert.ok(parse({ room: 'lobby', name: 'x'.repeat(41) }).error);
  assert.ok(parse({ room: 'lobby', name: 'a\nb' }).error);
  assert.ok(parse(null).error);
  const ok = parse({ room: ' Team-1 ', name: ' Ana ' });
  assert.equal(ok.room, 'team-1');
  assert.equal(ok.name, 'Ana');
});

test('bad input answers 400', async () => {
  assert.equal((await POST(request({ room: 'x', name: 'Ana' }))).status, 400);
  const notJson = new Request('http://localhost/api/token', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: 'nope' });
  assert.equal((await POST(notJson)).status, 400);
});

test('each IP address gets LIMIT requests a minute', async () => {
  const ip = '192.0.2.77';
  for (let i = 0; i < LIMIT; i++) assert.equal((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status, 200);
  assert.equal((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status, 429);

  const t = 1_000_000;
  for (let i = 0; i < LIMIT; i++) assert.ok(allow('192.0.2.78', t));
  assert.ok(!allow('192.0.2.78', t));
  assert.ok(allow('192.0.2.78', t + 60_001), 'a new window starts after a minute');
});

test('without the secret it answers 500 and says what to set', async () => {
  const saved = process.env.PURPLEUME_API_SECRET;
  delete process.env.PURPLEUME_API_SECRET;
  try {
    const mod = await import(`../api/token.js?fresh=${Date.now()}`);
    const res = await mod.POST(request({ room: 'lobby', name: 'Ana' }));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved;
  }
});
