import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { params, request } from './helpers';
import { POST as session } from '../app/api/session/route';
import { POST as token, TTL } from '../app/api/rooms/[id]/token/route';

test('a name and a goal give a camera-only token for a room on the list', async () => {
  const res = await session(request('/api/session', null, { name: ' Mia ', goal: 'chapter\n4   of the book' }));
  assert.equal(res.status, 204);
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const t = await token(new Request('http://localhost/api/rooms/library/token', { method: 'POST', headers: { cookie } }), params('library'));
  assert.equal(t.status, 200);
  const { claims } = decodeToken((await t.json()).token);
  assert.equal(claims.room, 'study-library');
  assert.match(claims.sub, /^s-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Mia');
  assert.deepEqual(JSON.parse(claims.metadata!), { goal: 'chapter 4 of the book' });
  assert.equal(claims.exp - claims.iat, TTL);
  // No microphone, no screen.
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera'], message: true });
});

test('no name, no cookie, a forged cookie or a room not on the list: no token', async () => {
  assert.equal((await session(request('/api/session', null, { name: '' }))).status, 400);
  assert.equal((await token(request('/api/rooms/library/token', null), params('library'))).status, 401);
  const forged = new Request('http://localhost/api/rooms/library/token', { method: 'POST', headers: { cookie: 'study-together=eyJ9.abc' } });
  assert.equal((await token(forged, params('library'))).status, 401);
  const student = { identity: 's-1', name: 'Mia', goal: '' };
  assert.equal((await token(request('/api/rooms/kitchen/token', student), params('kitchen'))).status, 404);
  assert.equal((await token(request('/api/rooms/constructor/token', student), params('constructor'))).status, 404);
  assert.equal((await token(request('/api/rooms/pomodoro/token', student), params('pomodoro'))).status, 200);
});
