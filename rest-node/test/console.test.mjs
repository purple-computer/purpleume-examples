import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADMIN_PASSCODE = 'correct horse battery';

const ROOM = { name: 'appt-8812', region: 'global', sid: 'RM_1', createdAt: '2026-12-01T10:00:00Z', participantCount: 2, moderated: false };
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? 'GET';
  const u = new URL(String(url));
  calls.push({ call: `${method} ${u.pathname}${u.search}`, body: init.body ? JSON.parse(init.body) : undefined });
  const p = u.pathname;
  const notFound = () => Response.json({ error: { code: 'not_found', message: 'room not active' } }, { status: 404 });
  if (!p.includes('/appt-8812') && p !== '/v1/rooms') return notFound();
  if (method === 'GET' && p === '/v1/rooms') return Response.json({ data: [ROOM], nextCursor: null });
  if (method === 'GET' && p === '/v1/rooms/appt-8812') return Response.json(ROOM);
  if (method === 'GET' && p === '/v1/rooms/appt-8812/participants') {
    return Response.json({
      data: [{ sid: 'pa_1', identity: 'guest-1', name: 'Ana', joinedAt: '2026-12-01T10:00:01Z', connection: 'udp', tracks: [{ sid: 'TR_1', kind: 'audio', source: 'microphone', muted: false }] }],
      nextCursor: null,
    });
  }
  return new Response(null, { status: 204 });
};

const { GET: rooms } = await import('../api/rooms.js');
const { POST: participant } = await import('../api/participant.js');
const { POST: room } = await import('../api/room.js');
const { POST: staffToken } = await import('../api/staff-token.js');
const { POST: token } = await import('../api/token.js');

let n = 0;
const PASS = 'correct horse battery';
function req(path, { method = 'GET', body, passcode = PASS } = {}) {
  const headers = { 'x-forwarded-for': `198.51.100.${++n}` };
  if (body) headers['content-type'] = 'application/json';
  if (passcode) headers.authorization = `Bearer ${passcode}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body && JSON.stringify(body) });
}
const post = (fn, path, body, passcode) => fn(req(path, { method: 'POST', body, passcode }));

test('every console route needs the passcode before any REST call', async () => {
  calls.length = 0;
  for (const passcode of [null, 'wrong passcode!!']) {
    assert.equal((await rooms(req('/api/rooms', { passcode }))).status, 401);
    assert.equal((await post(participant, '/api/participant', { room: 'appt-8812', identity: 'guest-1', action: 'ban' }, passcode)).status, 401);
    assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'close' }, passcode)).status, 401);
    assert.equal((await post(staffToken, '/api/staff-token', { room: 'appt-8812' }, passcode)).status, 401);
  }
  assert.equal(calls.length, 0);
});

test('the rooms, and one room with its participants', async () => {
  const list = await (await rooms(req('/api/rooms'))).json();
  assert.deepEqual(list.rooms, [ROOM]);
  const one = await (await rooms(req('/api/rooms?room=appt-8812'))).json();
  assert.equal(one.room.name, 'appt-8812');
  assert.deepEqual(one.participants, [{ identity: 'guest-1', name: 'Ana', joinedAt: '2026-12-01T10:00:01Z', connection: 'udp', tracks: [{ source: 'microphone', muted: false }] }]);
  const gone = await rooms(req('/api/rooms?room=ended-room'));
  assert.equal(gone.status, 404);
  assert.equal((await gone.json()).error, 'not_found');
});

test('remove, ban, mute and unmute make the REST calls', async () => {
  const target = { room: 'appt-8812', identity: 'guest-1' };
  calls.length = 0;
  for (const action of ['remove', 'ban', 'mute', 'unmute']) {
    assert.equal((await post(participant, '/api/participant', { ...target, action })).status, 204, action);
  }
  assert.deepEqual(calls.map((c) => c.call), [
    'DELETE /v1/rooms/appt-8812/participants/guest-1',
    'DELETE /v1/rooms/appt-8812/participants/guest-1?ban=true',
    'POST /v1/rooms/appt-8812/participants/guest-1/mute',
    'POST /v1/rooms/appt-8812/participants/guest-1/mute',
  ]);
  assert.deepEqual(calls[2].body, { muted: true, sources: ['microphone'] });
  assert.deepEqual(calls[3].body, { muted: false, sources: ['microphone'] });
});

test('close and announce', async () => {
  calls.length = 0;
  assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'message', text: 'Five minutes left' })).status, 204);
  assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'close' })).status, 204);
  assert.deepEqual(calls.map((c) => c.call), ['POST /v1/rooms/appt-8812/messages', 'DELETE /v1/rooms/appt-8812']);
  assert.deepEqual(calls[0].body, { payload: 'Five minutes left', topic: 'announcements' });
  assert.equal((await post(room, '/api/room', { room: 'ended-room', action: 'close' })).status, 404);
});

test('bad input is refused before any REST call', async () => {
  calls.length = 0;
  assert.equal((await post(participant, '/api/participant', { room: 'appt-8812', identity: 'guest-1', action: 'explode' })).status, 400);
  assert.equal((await post(participant, '/api/participant', { room: 'appt-8812', action: 'ban' })).status, 400);
  assert.equal((await post(participant, '/api/participant', { room: 'a b', identity: 'guest-1', action: 'ban' })).status, 400);
  assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'message', text: '' })).status, 400);
  assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'message', text: 'x'.repeat(501) })).status, 400);
  assert.equal((await post(room, '/api/room', { room: 'appt-8812', action: 'reopen' })).status, 400);
  assert.equal(calls.length, 0);
});

test('the staff token can watch but not publish', async () => {
  const { token: t } = await (await post(staffToken, '/api/staff-token', { room: 'appt-8812' })).json();
  const { claims } = decodeToken(t);
  assert.equal(claims.room, 'appt-8812');
  assert.match(claims.sub, /^staff-/);
  assert.equal(claims.grants.publish, false);
  assert.equal(claims.grants.subscribe, true);
});

test('guests get a token for the room they name, without the passcode; nothing is created', async () => {
  calls.length = 0;
  const res = await post(token, '/api/token', { room: 'appt-8812', name: 'Ana' }, null);
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'appt-8812');
  assert.match(claims.sub, /^guest-/);
  assert.equal(calls.length, 0);
});

test('without the settings it answers 500 and says what to set', async () => {
  const saved = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  try {
    const res = await rooms(req('/api/rooms'));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /ADMIN_PASSCODE/);
  } finally {
    process.env.ADMIN_PASSCODE = saved;
  }
});
