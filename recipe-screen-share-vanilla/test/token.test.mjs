import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PRESENTER_PASSCODE = 'correct horse battery';
const { POST, parse, seatOf, seatFor, isPresenterPasscode, allow, LIMIT, ROOM_PREFIX } = await import('../api/token.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const claimsOf = async (res) => decodeToken((await res.json()).token).claims;

test('without a passcode: camera and microphone, no screen', async () => {
  const res = await POST(request({ room: 'Lobby', name: 'Ana' }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  const { claims } = decodeToken(body.token);
  assert.equal(body.role, 'attendee');
  assert.equal(claims.room, `${ROOM_PREFIX}lobby`);
  assert.equal(claims.name, 'Ana');
  assert.match(claims.sub, /^guest-[0-9a-f-]{36}$/);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.equal(claims.grants.message, false);
  assert.ok(claims.exp - claims.iat <= 600);
});

test('with the presenters\' passcode: the screen as well', async () => {
  const res = await POST(request({ room: 'lobby', name: 'Ben', passcode: 'correct horse battery' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.role, 'presenter');
  assert.deepEqual(decodeToken(body.token).claims.grants.sources, ['camera', 'microphone', 'screen']);
});

test('a wrong passcode is refused, not turned into an attendee', async () => {
  const res = await POST(request({ room: 'lobby', name: 'Ben', passcode: 'correct horse' }));
  assert.equal(res.status, 403);
  assert.equal(isPresenterPasscode('Correct horse battery'), false);
  assert.equal(isPresenterPasscode(''), false);
  assert.equal(isPresenterPasscode(undefined), false);
});

test('a passcode shorter than 12 characters on the server lets nobody present', async () => {
  const saved = process.env.PRESENTER_PASSCODE;
  process.env.PRESENTER_PASSCODE = 'short';
  try {
    assert.equal(isPresenterPasscode('short'), false);
    assert.equal((await POST(request({ room: 'lobby', name: 'Ben', passcode: 'short' }))).status, 403);
    delete process.env.PRESENTER_PASSCODE;
    assert.equal(isPresenterPasscode(''), false);
  } finally {
    process.env.PRESENTER_PASSCODE = saved;
  }
});

test('a seat keeps the identity and the role, in its own room only', async () => {
  const first = await (await POST(request({ room: 'lobby', name: 'Ben', passcode: 'correct horse battery' }))).json();
  const again = await POST(request({ room: 'lobby', name: 'Ben', seat: first.seat }));
  const claims = await claimsOf(again);
  assert.equal(claims.sub, decodeToken(first.token).claims.sub);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone', 'screen']);

  assert.equal((await POST(request({ room: 'other', name: 'Ben', seat: first.seat }))).status, 400);
});

test('an attendee cannot turn their seat into a presenter seat', async () => {
  const first = await (await POST(request({ room: 'lobby', name: 'Ana' }))).json();
  const edited = first.seat.replace('.attendee.', '.presenter.');
  assert.equal(seatOf(`${ROOM_PREFIX}lobby`, edited), null);
  assert.equal((await POST(request({ room: 'lobby', name: 'Ana', seat: edited }))).status, 400);
  const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.presenter.not-the-mac`;
  assert.equal(seatOf(`${ROOM_PREFIX}lobby`, forged), null);
  const otherRoom = seatFor(`${ROOM_PREFIX}elsewhere`, `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`, 'presenter');
  assert.equal(seatOf(`${ROOM_PREFIX}lobby`, otherRoom), null);
});

test('room and name are checked', async () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: '../admin', name: 'x' }).error);
  assert.ok(parse({ room: 'lobby', name: '' }).error);
  assert.ok(parse({ room: 'lobby', name: 'a\nb' }).error);
  assert.ok(parse(null).error);
  assert.deepEqual(parse({ room: ' Team-1 ', name: ' Ana ' }), { room: 'team-1', name: 'Ana', passcode: '', seat: undefined });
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
  assert.ok(allow('192.0.2.78', t + 60_001));
});

test('without the API secret it answers 500 and says what to set', async () => {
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
