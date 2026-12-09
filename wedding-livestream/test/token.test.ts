import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { fakeRest, freshKv, garcia, request, tanaka, venue } from './helpers';
import { codeFor, householdFor } from '../lib/guests';
import { POST as invite } from '../app/api/invite/route';
import { POST as signIn } from '../app/api/venue/route';
import { POST as token, TTL } from '../app/api/token/route';

beforeEach(() => void freshKv());

test('invitation codes: each household has its own, case and spaces do not matter, a guess does not work', () => {
  const code = codeFor('tanaka');
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{10}$/);
  assert.notEqual(code, codeFor('garcia'));
  assert.equal(householdFor(code)?.id, 'tanaka');
  assert.equal(householdFor(`${code.slice(0, 5).toLowerCase()} ${code.slice(5)}`)?.id, 'tanaka');
  assert.equal(householdFor('AAAAAAAAAA'), null);
  assert.equal(householdFor(''), null);
});

test('opening an invitation: a code on the list sets the session, a wrong one is refused and limited', async () => {
  const ok = await invite(request('/api/invite', null, { code: codeFor('garcia'), names: 'Rosa' }));
  assert.deepEqual(await ok.json(), { household: 'Grandma and Grandpa Garcia', names: 'Rosa' });
  assert.match(ok.headers.get('set-cookie') ?? '', /^wedding=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal((await invite(request('/api/invite', null, { code: codeFor('garcia'), names: ' ' }))).status, 400);
  const wrong = () => invite(request('/api/invite', null, { code: 'NOTACODE00', names: 'Eve' }, 'POST', { 'x-forwarded-for': '203.0.113.9' }));
  for (let i = 0; i < 10; i++) assert.equal((await wrong()).status, 403);
  assert.equal((await wrong()).status, 429);
});

test('a guest watches: no publishing, no sending, the household in the identity', async () => {
  fakeRest();
  const res = await token(request('/api/token', tanaka));
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, 'wedding-test');
  assert.equal(claims.sub, 'guest-tanaka-0a1b2c3d');
  assert.equal(claims.name, 'Aiko and Ken (The Tanaka family)');
  assert.equal(claims.exp - claims.iat, TTL);
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: false });
});

test('the venue sends camera and microphone; the passcode signs it in', async () => {
  const { claims } = decodeToken((await (await token(request('/api/token', venue))).json()).token);
  assert.equal(claims.sub, 'venue');
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(claims.grants, { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false });
  assert.equal((await signIn(request('/api/venue', null, { passcode: 'rings and roses 77' }))).status, 200);
  assert.equal((await signIn(request('/api/venue', null, { passcode: 'guess' }))).status, 403);
});

test('no session, or a forged one, gets no token', async () => {
  assert.equal((await token(request('/api/token', null))).status, 401);
  const forged = new Request('http://localhost/api/token', { method: 'POST', headers: { cookie: 'wedding=eyJraW5kIjoidmVudWUifQ.forged' } });
  assert.equal((await token(forged)).status, 401);
});

test('three people per invitation at a time; the same person reconnecting is not counted', async () => {
  fakeRest(['venue', 'guest-tanaka-11111111', 'guest-tanaka-22222222', 'guest-garcia-33333333']);
  assert.equal((await token(request('/api/token', tanaka))).status, 200);
  fakeRest(['venue', 'guest-tanaka-11111111', 'guest-tanaka-22222222', 'guest-tanaka-33333333']);
  const full = await token(request('/api/token', tanaka));
  assert.equal(full.status, 403);
  assert.match((await full.json()).error, /3 people are already watching/);
  assert.equal((await token(request('/api/token', garcia))).status, 200);
  fakeRest(['guest-tanaka-11111111', 'guest-tanaka-22222222', 'guest-tanaka-0a1b2c3d']);
  assert.equal((await token(request('/api/token', tanaka))).status, 200);
  // The room is not open yet: nobody is watching.
  fakeRest('not_found');
  assert.equal((await token(request('/api/token', tanaka))).status, 200);
});
