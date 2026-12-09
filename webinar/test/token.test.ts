import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { attendee, freshKv, presenter, request } from './helpers';
import { POST as join } from '../app/api/join/route';
import { POST as token, TTL } from '../app/api/token/route';

beforeEach(() => void freshKv());

test('a presenter may publish camera, microphone and screen, and send messages', async () => {
  const res = await token(request('/api/token', presenter));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'webinar-test');
  assert.equal(claims.sub, 'presenter-p1');
  assert.equal(claims.name, 'Pia');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
});

test('an attendee watches: no publishing, but may send questions', async () => {
  const { claims } = decodeToken((await (await token(request('/api/token', attendee))).json()).token);
  assert.equal(claims.sub, 'attendee-a1');
  assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: true });
});

test('no session, or a forged one, gets no token', async () => {
  assert.equal((await token(request('/api/token', null))).status, 401);
  const forged = new Request('http://localhost/api/token', { method: 'POST', headers: { cookie: 'webinar=eyJyb2xlIjoicHJlc2VudGVyIn0.forged' } });
  assert.equal((await token(forged)).status, 401);
});

test('join: the presenter passcode makes a presenter, a wrong one is refused, none makes an attendee', async () => {
  const ok = await join(request('/api/join', null, { name: 'Pia', passcode: 'stage door 42 open' }));
  assert.deepEqual(await ok.json(), { role: 'presenter', name: 'Pia' });
  assert.match(ok.headers.get('set-cookie') ?? '', /^webinar=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal((await join(request('/api/join', null, { name: 'Eve', passcode: 'guess' }))).status, 403);
  assert.deepEqual(await (await join(request('/api/join', null, { name: 'Ann' }))).json(), { role: 'attendee', name: 'Ann' });
  assert.equal((await join(request('/api/join', null, { name: '  ' }))).status, 400);
});

test('wrong passcodes from one address are limited', async () => {
  const wrong = () => join(new Request('http://localhost/api/join', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ name: 'Eve', passcode: 'guess' }) }));
  for (let i = 0; i < 10; i++) assert.equal((await wrong()).status, 403);
  assert.equal((await wrong()).status, 429);
});
