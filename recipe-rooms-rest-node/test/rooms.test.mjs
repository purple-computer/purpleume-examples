import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls below go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.STAFF_PASSCODE = 'correct horse battery';

const ROOM = { name: 'appt-8812', region: 'global', sid: 'RM_1', createdAt: '2026-12-01T10:00:00Z', participantCount: 2, moderated: false };
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? 'GET';
  const { pathname } = new URL(String(url));
  calls.push(`${method} ${pathname}`);
  const notFound = () => Response.json({ error: { code: 'not_found', message: 'room not active' } }, { status: 404 });
  if (method === 'GET' && pathname === '/v1/rooms') return Response.json({ data: [ROOM], nextCursor: null });
  if (method === 'GET' && pathname === '/v1/rooms/appt-8812') return Response.json(ROOM);
  if (method === 'GET' && pathname === '/v1/rooms/appt-8812/participants') {
    return Response.json({
      data: [{ sid: 'pa_1', identity: 'guest-1', name: 'Ana', joinedAt: '2026-12-01T10:00:01Z', tracks: [{ sid: 'TR_1', kind: 'audio', source: 'microphone', muted: false }] }],
      nextCursor: null,
    });
  }
  if (method === 'DELETE' && pathname === '/v1/rooms/appt-8812') return new Response(null, { status: 204 });
  return notFound();
};

const { POST: token } = await import('../api/token.js');
const { GET: rooms } = await import('../api/rooms.js');
const { POST: close } = await import('../api/close.js');

let n = 0;
function req(path, { method = 'GET', body, passcode } = {}) {
  const headers = { 'x-forwarded-for': `198.51.100.${++n}` };
  if (body) headers['content-type'] = 'application/json';
  if (passcode) headers.authorization = `Bearer ${passcode}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body && JSON.stringify(body) });
}
const staff = 'correct horse battery';

test('guests get a token for the room they name; nothing is created at purpleUMe', async () => {
  calls.length = 0;
  const res = await token(req('/api/token', { method: 'POST', body: { room: 'appt-8812', name: 'Ana' } }));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'appt-8812');
  assert.match(claims.sub, /^guest-/);
  assert.equal(calls.length, 0);
});

test('the dashboard functions need the staff passcode', async () => {
  calls.length = 0;
  assert.equal((await rooms(req('/api/rooms'))).status, 401);
  assert.equal((await rooms(req('/api/rooms', { passcode: 'wrong passcode!' }))).status, 401);
  assert.equal((await close(req('/api/close', { method: 'POST', body: { room: 'appt-8812' } }))).status, 401);
  assert.equal(calls.length, 0, 'nothing reached the REST API');
});

test('rooms list', async () => {
  const res = await rooms(req('/api/rooms', { passcode: staff }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { rooms: [ROOM], nextCursor: null });
});

test('rooms get, with the participants', async () => {
  const res = await rooms(req('/api/rooms?room=appt-8812', { passcode: staff }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.room.name, 'appt-8812');
  assert.deepEqual(body.participants, [{ identity: 'guest-1', name: 'Ana', joinedAt: '2026-12-01T10:00:01Z', tracks: [{ source: 'microphone', muted: false }] }]);
  assert.equal(body.more, false);
});

test('a room that is not open answers 404, a bad name 400', async () => {
  assert.equal((await rooms(req('/api/rooms?room=ended-room', { passcode: staff }))).status, 404);
  assert.equal((await rooms(req('/api/rooms?room=a%20b', { passcode: staff }))).status, 400);
});

test('close sends DELETE /v1/rooms/<room>', async () => {
  calls.length = 0;
  const res = await close(req('/api/close', { method: 'POST', body: { room: 'appt-8812' }, passcode: staff }));
  assert.equal(res.status, 204);
  assert.deepEqual(calls, ['DELETE /v1/rooms/appt-8812']);
  assert.equal((await close(req('/api/close', { method: 'POST', body: { room: 'ended-room' }, passcode: staff }))).status, 404);
  assert.equal((await close(req('/api/close', { method: 'POST', body: {}, passcode: staff }))).status, 400);
});

test('without the settings it answers 500 and says what to set', async () => {
  const saved = process.env.STAFF_PASSCODE;
  delete process.env.STAFF_PASSCODE;
  try {
    const res = await rooms(req('/api/rooms', { passcode: staff }));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /STAFF_PASSCODE/);
  } finally {
    process.env.STAFF_PASSCODE = saved;
  }
});
