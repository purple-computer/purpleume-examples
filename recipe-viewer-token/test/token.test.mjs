import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.SPEAKER_PASSCODE = 'correct horse battery';
const { POST, parse } = await import('../api/token.js');

let n = 0;
async function join(body, ip = `198.51.100.${++n}`) {
  const res = await POST(new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  }));
  return { status: res.status, ...(await res.json()) };
}

test('without the passcode: a viewer token with publish false written out', async () => {
  const r = await join({ room: 'town-hall', name: 'Ana' });
  assert.equal(r.status, 200);
  assert.equal(r.role, 'viewer');
  const { claims } = decodeToken(r.token);
  assert.match(claims.sub, /^viewer-[0-9a-f-]{36}$/);
  assert.equal(claims.grants.publish, false, 'an omitted grant would allow publishing');
  assert.equal(claims.grants.subscribe, true);
  assert.ok(!claims.grants.sources?.length, 'no sources to publish');
  assert.ok(claims.exp - claims.iat <= 300, 'viewer tokens are short');
});

test('with the passcode: a speaker token for the camera and the microphone', async () => {
  const r = await join({ room: 'town-hall', name: 'Host', passcode: 'correct horse battery' });
  assert.equal(r.role, 'speaker');
  const { claims } = decodeToken(r.token);
  assert.match(claims.sub, /^speaker-/);
  assert.equal(claims.grants.publish, true);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
});

test('a wrong passcode is refused, not turned into a viewer', async () => {
  assert.equal((await join({ room: 'town-hall', name: 'Eve', passcode: 'guess' })).status, 401);
});

test('a viewer stays a viewer on reconnect; a seat cannot be moved to another room', async () => {
  const v = await join({ room: 'town-hall', name: 'Ana' });
  const again = await join({ room: 'town-hall', name: 'Ana', seat: v.seat });
  assert.equal(again.role, 'viewer');
  assert.equal(decodeToken(again.token).claims.sub, decodeToken(v.token).claims.sub);
  assert.equal(decodeToken(again.token).claims.grants.publish, false);
  assert.equal((await join({ room: 'other-room', name: 'Ana', seat: v.seat })).status, 400);
  // Changing a viewer seat into a speaker seat breaks the HMAC.
  const forged = v.seat.replace(/^viewer-/, 'speaker-');
  assert.equal((await join({ room: 'town-hall', name: 'Ana', seat: forged })).status, 400);
});

test('room and name are checked', () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: 'lobby', name: '' }).error);
  assert.ok(parse(null).error);
});

test('each IP address gets 10 tokens a minute', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await join({ room: 'town-hall', name: 'Ana' }, '192.0.2.7')).status, 200);
  assert.equal((await join({ room: 'town-hall', name: 'Ana' }, '192.0.2.7')).status, 429);
});
