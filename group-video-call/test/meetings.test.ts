import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { params, request } from './helpers';
import { newMeetingId, roomOf } from '../lib/meetings';
import { POST as create } from '../app/api/meetings/route';
import { POST as join } from '../app/api/meetings/[id]/join/route';
import { POST as token, TTL } from '../app/api/meetings/[id]/token/route';

process.env.HOST_PASSCODE = 'host passcode for tests';

test('a meeting id made by the server names a room; a changed or made-up one does not', () => {
  const id = newMeetingId();
  assert.match(roomOf(id)!, /^meet-[a-z0-9]{10}$/);
  assert.notEqual(roomOf(newMeetingId()), roomOf(id));
  const [random, tag] = id.split('-');
  const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
  assert.equal(roomOf(`${other}-${tag}`), null);
  for (const bad of ['', 'meet', `${random}-000000000000`, `${random}`, 42, null]) assert.equal(roomOf(bad), null, String(bad));
});

test('only the host passcode creates a meeting', async () => {
  assert.equal((await create(request('/api/meetings', null, { passcode: 'wrong' }))).status, 403);
  assert.equal((await create(request('/api/meetings', null, {}))).status, 403);
  const res = await create(request('/api/meetings', null, { passcode: 'host passcode for tests' }));
  assert.equal(res.status, 200);
  const { id, path } = await res.json();
  assert.equal(path, `/m/${id}`);
  assert.notEqual(roomOf(id), null);
});

test('a short host passcode in the environment is a setting error, not an open door', async () => {
  process.env.HOST_PASSCODE = 'short';
  try {
    const res = await create(request('/api/meetings', null, { passcode: 'short' }));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /HOST_PASSCODE/);
  } finally {
    process.env.HOST_PASSCODE = 'host passcode for tests';
  }
});

async function cookieFor(id: string, name: string): Promise<string> {
  const res = await join(request(`/api/meetings/${id}/join`, null, { name }), params(id));
  assert.equal(res.status, 204);
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('joining with a name gives a token for the meeting room, with a server-made identity', async () => {
  const id = newMeetingId();
  const cookie = await cookieFor(id, '  Ana\u0000 ');
  const res = await token(new Request(`http://localhost/api/meetings/${id}/token`, { method: 'POST', headers: { cookie } }), params(id));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, roomOf(id));
  assert.match(claims.sub, /^u-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
});

test('no name, a made-up meeting, no cookie, or a cookie of another meeting: no token', async () => {
  const id = newMeetingId();
  assert.equal((await join(request(`/api/meetings/${id}/join`, null, { name: '   ' }), params(id))).status, 400);
  assert.equal((await join(request('/api/meetings/x/join', null, { name: 'Ana' }), params('x'))).status, 404);
  assert.equal((await token(request(`/api/meetings/${id}/token`, null), params(id))).status, 401);

  const other = newMeetingId();
  const cookie = await cookieFor(other, 'Bo');
  const res = await token(new Request(`http://localhost/api/meetings/${id}/token`, { method: 'POST', headers: { cookie } }), params(id));
  assert.equal(res.status, 403);

  const forged = new Request(`http://localhost/api/meetings/${id}/token`, { method: 'POST', headers: { cookie: `${cookie.split('.')[0]}.forged` } });
  assert.equal((await token(forged, params(id))).status, 401);
  assert.equal((await token(request(`/api/meetings/${id}/token`, { meeting: id, identity: 'u-1', name: 'x' }), params('nope'))).status, 404);
});
