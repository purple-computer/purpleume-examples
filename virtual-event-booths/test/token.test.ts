import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { attendee, freshKv, request, speaker, staff } from './helpers';
import { POST as join } from '../app/api/join/route';
import { POST as token, TTL } from '../app/api/token/route';

beforeEach(() => void freshKv());

async function claimsFor(who: typeof speaker, target: unknown) {
  const res = await token(request('/api/token', who, { target }));
  assert.equal(res.status, 200);
  return decodeToken((await res.json()).token).claims;
}

test('a speaker on stage may publish camera, microphone and screen', async () => {
  const claims = await claimsFor(speaker, 'stage');
  assert.equal(claims.room, 'devconf-test-stage');
  assert.equal(claims.sub, 'speaker-s1');
  assert.equal(claims.name, 'Sia');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
});

test('attendees and staff watch the stage without publishing', async () => {
  for (const who of [attendee, staff]) {
    const claims = await claimsFor(who, 'stage');
    assert.equal(claims.room, 'devconf-test-stage');
    assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: false });
  }
});

test('in a booth everyone has camera, microphone and chat, in that booth room only', async () => {
  for (const who of [attendee, staff, speaker]) {
    const claims = await claimsFor(who, 'booth:datapipe');
    assert.equal(claims.room, 'devconf-test-booth-datapipe');
    assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  }
  assert.equal((await claimsFor(staff, 'booth:acme-cloud')).sub, 'staff-t1');
});

test('an unknown booth, a raw room name or no target gets no token', async () => {
  for (const target of ['booth:nope', 'devconf-test-stage', 'booth:', undefined, 42]) {
    assert.equal((await token(request('/api/token', attendee, { target }))).status, 404, String(target));
  }
});

test('no session, or a forged one, gets no token', async () => {
  assert.equal((await token(request('/api/token', null, { target: 'stage' }))).status, 401);
  const forged = new Request('http://localhost/api/token', { method: 'POST', headers: { cookie: 'event=eyJyb2xlIjoic3BlYWtlciJ9.forged' }, body: '{"target":"stage"}' });
  assert.equal((await token(forged)).status, 401);
});

test('join: each passcode gives its role, a wrong one is refused and limited', async () => {
  const ok = await join(request('/api/join', null, { name: 'Sia', passcode: 'keynote door 42 open' }));
  assert.deepEqual(await ok.json(), { role: 'speaker', name: 'Sia' });
  assert.match(ok.headers.get('set-cookie') ?? '', /^event=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.deepEqual(await (await join(request('/api/join', null, { name: 'Tom', passcode: 'booth staff only 7' }))).json(), { role: 'staff', name: 'Tom' });
  assert.deepEqual(await (await join(request('/api/join', null, { name: 'Ann' }))).json(), { role: 'attendee', name: 'Ann' });
  assert.equal((await join(request('/api/join', null, { name: '  ' }))).status, 400);
  const wrong = () => join(new Request('http://localhost/api/join', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ name: 'Eve', passcode: 'guess' }) }));
  for (let i = 0; i < 10; i++) assert.equal((await wrong()).status, 403);
  assert.equal((await wrong()).status, 429);
});
