import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { ana, freshLimits, request } from './helpers';
import { POST as join } from '../app/api/join/route';
import { POST as token, TTL } from '../app/api/token/route';

beforeEach(freshLimits);

test('a member gets a token for the team room: camera, microphone and messages', async () => {
  const res = await token(request('/api/token', ana));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'team-test');
  assert.equal(claims.sub, 'person-a1');
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
});

test('no session, or a forged one, gets no token', async () => {
  assert.equal((await token(request('/api/token', null))).status, 401);
  const forged = new Request('http://localhost/api/token', { method: 'POST', headers: { cookie: 'ai-chat=eyJpZCI6ImEiLCJuYW1lIjoiRXZlIn0.forged' } });
  assert.equal((await token(forged)).status, 401);
});

test('join: the team passcode signs in, a wrong one or none is refused', async () => {
  const ok = await join(request('/api/join', null, { name: 'Ana', passcode: 'blue team 2026 room' }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).name, 'Ana');
  assert.match(ok.headers.get('set-cookie') ?? '', /^ai-chat=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal((await join(request('/api/join', null, { name: 'Eve', passcode: 'guess' }))).status, 403);
  assert.equal((await join(request('/api/join', null, { name: 'Eve' }))).status, 403);
  assert.equal((await join(request('/api/join', null, { name: '  ', passcode: 'blue team 2026 room' }))).status, 400);
});

test('wrong passcodes from one address are limited', async () => {
  const wrong = () => join(new Request('http://localhost/api/join', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ name: 'Eve', passcode: 'guess' }) }));
  for (let i = 0; i < 10; i++) assert.equal((await wrong()).status, 403);
  assert.equal((await wrong()).status, 429);
});
