import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls below go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEACHER_PASSCODE = 'correct horse battery';

const S1 = 'student-11111111-1111-1111-1111-111111111111';
const S2 = 'student-22222222-2222-2222-2222-222222222222';
const T = 'teacher-33333333-3333-3333-3333-333333333333';
const GONE = 'student-00000000-0000-0000-0000-000000000000';
const mutes = [];
globalThis.fetch = async (url, init = {}) => {
  const { pathname } = new URL(String(url));
  if ((init.method ?? 'GET') === 'GET' && pathname.endsWith('/participants')) {
    const p = (identity) => ({ sid: `pa_${identity}`, identity, joinedAt: '2026-12-01T00:00:00Z', tracks: [] });
    return Response.json({ data: [p(T), p(S1), p(S2)], nextCursor: null });
  }
  const m = pathname.match(/^\/v1\/rooms\/([^/]+)\/participants\/([^/]+)\/mute$/);
  if (m) {
    if (m[2] === GONE) return Response.json({ error: { code: 'not_found', message: 'gone' } }, { status: 404 });
    mutes.push({ room: m[1], identity: m[2], body: JSON.parse(init.body) });
    if (m[2] === S2) return Response.json({ error: { code: 'invalid_request', message: 'no' } }, { status: 400 });
    return new Response(null, { status: 204 });
  }
  return Response.json({ error: { code: 'not_found', message: 'not found' } }, { status: 404 });
};

const { POST: token } = await import('../api/token.js');
const { POST: mute } = await import('../api/mute.js');

let n = 0;
function post(path, body) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` },
    body: JSON.stringify(body),
  });
}
async function join(body) {
  const res = await token(post('/api/token', body));
  return { status: res.status, ...(await res.json()) };
}

test('students and teachers get their roles; a wrong passcode is refused', async () => {
  const s = await join({ room: 'class-1', name: 'Ana' });
  assert.equal(s.role, 'student');
  assert.match(decodeToken(s.token).claims.sub, /^student-/);
  const t = await join({ room: 'class-1', name: 'Ms Lee', passcode: 'correct horse battery' });
  assert.equal(t.role, 'teacher');
  assert.equal((await join({ room: 'class-1', name: 'Eve', passcode: 'guess' })).status, 401);
});

test('only a teacher of the room can mute', async () => {
  const s = await join({ room: 'class-1', name: 'Ana' });
  const other = await join({ room: 'class-2', name: 'Mr Ito', passcode: 'correct horse battery' });
  mutes.length = 0;
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: s.seat, identity: S1, muted: true }))).status, 403);
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: other.seat, identity: S1, muted: true }))).status, 403);
  assert.equal((await mute(post('/api/mute', { room: 'class-1', identity: S1, muted: true }))).status, 403);
  assert.equal(mutes.length, 0);
});

test('a teacher mutes and lets speak one student, microphone only', async () => {
  const t = await join({ room: 'class-1', name: 'Ms Lee', passcode: 'correct horse battery' });
  mutes.length = 0;
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: t.seat, identity: S1, muted: true }))).status, 204);
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: t.seat, identity: S1, muted: false }))).status, 204);
  assert.deepEqual(mutes, [
    { room: 'class-1', identity: S1, body: { muted: true, sources: ['microphone'] } },
    { room: 'class-1', identity: S1, body: { muted: false, sources: ['microphone'] } },
  ]);
  // Teachers are not muted from here, and muted must be a boolean.
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: t.seat, identity: T, muted: true }))).status, 400);
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: t.seat, identity: S1 }))).status, 400);
});

test('Mute all mutes every student, skips teachers and counts failures', async () => {
  const t = await join({ room: 'class-1', name: 'Ms Lee', passcode: 'correct horse battery' });
  mutes.length = 0;
  const res = await mute(post('/api/mute', { room: 'class-1', seat: t.seat, all: true, muted: true }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { muted: true, done: 1, failed: 1 });
  assert.deepEqual(mutes.map((m) => m.identity).sort(), [S1, S2]);
});

test('someone who left answers 404', async () => {
  const t = await join({ room: 'class-1', name: 'Ms Lee', passcode: 'correct horse battery' });
  assert.equal((await mute(post('/api/mute', { room: 'class-1', seat: t.seat, identity: GONE, muted: true }))).status, 404);
});
