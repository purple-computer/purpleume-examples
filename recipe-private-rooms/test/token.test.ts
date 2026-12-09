import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, params, request } from './helpers';
import { POST, TTL } from '../app/api/rooms/[id]/token/route';

beforeEach(() => void freshKv());

test('a member gets a short token for the group room, with an identity from the user id', async () => {
  const res = await POST(request('/api/rooms/design/token', 'bo'), params('design'));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'group-design');
  assert.equal(claims.sub, 'user-bo');
  assert.equal(claims.name, 'Bo');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.deepEqual(claims.grants?.sources, ['camera', 'microphone']);
});

test('someone who is not a member gets 403, nobody signed in 401, an unknown group 404', async () => {
  assert.equal((await POST(request('/api/rooms/design/token', 'chen'), params('design'))).status, 403);
  assert.equal((await POST(request('/api/rooms/design/token', null), params('design'))).status, 401);
  assert.equal((await POST(request('/api/rooms/nope/token', 'ana'), params('nope'))).status, 404);
});

test('a forged or expired session cookie counts as not signed in', async () => {
  const forged = new Request('http://localhost/x', { method: 'POST', headers: { cookie: 'private-rooms-session=ana.9999999999.forged' } });
  assert.equal((await POST(forged, params('design'))).status, 401);
  const { sessionValue } = await import('../lib/session');
  const old = new Request('http://localhost/x', { method: 'POST', headers: { cookie: `private-rooms-session=${sessionValue('ana', Date.now() - 13 * 3600_000)}` } });
  assert.equal((await POST(old, params('design'))).status, 401);
});
