import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEACHER_PASSCODE = 'correct horse battery';
const { POST, parse, SOURCES } = await import('../api/token.js');

let n = 0;
async function join(body, ip = `198.51.100.${++n}`) {
  const res = await POST(new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  }));
  return { status: res.status, ...(await res.json()) };
}
const grantsOf = (r) => decodeToken(r.token).claims.grants;

test('a student may publish the camera and the microphone, not the screen', async () => {
  const r = await join({ room: 'class-1', name: 'Ana' });
  assert.equal(r.status, 200);
  assert.equal(r.role, 'student');
  const { claims } = decodeToken(r.token);
  assert.match(claims.sub, /^student-[0-9a-f-]{36}$/);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.equal(claims.grants.publish, true);
  assert.deepEqual(JSON.parse(claims.metadata), { role: 'student' });
  assert.ok(claims.exp - claims.iat <= 600);
});

test('the teacher passcode adds screen sharing', async () => {
  const r = await join({ room: 'class-1', name: 'Ms Ito', passcode: 'correct horse battery' });
  assert.equal(r.role, 'teacher');
  assert.deepEqual(grantsOf(r).sources, ['camera', 'microphone', 'screen']);
});

test('voice only gets the microphone alone', async () => {
  const r = await join({ room: 'class-1', name: 'Ben', voiceOnly: true });
  assert.equal(r.role, 'voice');
  assert.deepEqual(grantsOf(r).sources, ['microphone']);
});

test('every role writes its sources out: an omitted list would allow everything', () => {
  for (const [role, sources] of Object.entries(SOURCES)) {
    assert.ok(Array.isArray(sources) && sources.length > 0, role);
  }
});

test('a wrong passcode is refused, not turned into a student', async () => {
  assert.equal((await join({ room: 'class-1', name: 'Eve', passcode: 'guess' })).status, 401);
});

test('voiceOnly cannot be used to get more', async () => {
  // Voice only with the teacher passcode is still the teacher: the passcode decides.
  const r = await join({ room: 'class-1', name: 'Ms Ito', passcode: 'correct horse battery', voiceOnly: true });
  assert.equal(r.role, 'teacher');
  // A string "true" is not a choice.
  assert.equal(parse({ room: 'class-1', name: 'x', voiceOnly: 'true' }).voiceOnly, false);
});

test('a seat keeps the role on reconnect and cannot be edited or moved', async () => {
  const s = await join({ room: 'class-1', name: 'Ana' });
  const again = await join({ room: 'class-1', name: 'Ana', seat: s.seat });
  assert.equal(again.role, 'student');
  assert.equal(decodeToken(again.token).claims.sub, decodeToken(s.token).claims.sub);
  assert.deepEqual(grantsOf(again).sources, ['camera', 'microphone']);
  // Changing the role in the seat breaks its HMAC.
  assert.equal((await join({ room: 'class-1', name: 'Ana', seat: s.seat.replace(/^student-/, 'teacher-') })).status, 400);
  assert.equal((await join({ room: 'class-2', name: 'Ana', seat: s.seat })).status, 400);
});

test('room and name are checked', () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: '../admin', name: 'x' }).error);
  assert.ok(parse({ room: 'class-1', name: '' }).error);
  assert.ok(parse(null).error);
});

test('passcode guesses are limited per address', async () => {
  const ip = '203.0.113.9';
  for (let i = 0; i < 5; i++) assert.equal((await join({ room: 'class-1', name: 'Eve', passcode: `guess-${i}` }, ip)).status, 401);
  assert.equal((await join({ room: 'class-1', name: 'Eve', passcode: 'correct horse battery' }, ip)).status, 429);
});

test('without the passcode setting it answers 500 and says what to set', async () => {
  const saved = process.env.TEACHER_PASSCODE;
  delete process.env.TEACHER_PASSCODE;
  try {
    const r = await join({ room: 'class-1', name: 'Ms Ito', passcode: 'anything at all' });
    assert.equal(r.status, 500);
    assert.match(r.error, /TEACHER_PASSCODE/);
  } finally {
    process.env.TEACHER_PASSCODE = saved;
  }
});
