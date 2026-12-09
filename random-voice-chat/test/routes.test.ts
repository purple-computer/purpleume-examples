import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { DEVICE_A, DEVICE_B, DEVICE_C, fakeRest, freshStore, request } from './helpers';
import { POST as match } from '../app/api/match/route';
import { POST as report } from '../app/api/report/route';
import { POST as token } from '../app/api/token/route';
import { identityOf } from '../lib/server';

beforeEach(() => void freshStore());

test('a visitor without a cookie gets an anonymous device id in an HttpOnly cookie', async () => {
  const res = await match(request('/api/match', null));
  assert.deepEqual(await res.json(), { status: 'waiting' });
  assert.match(res.headers.get('set-cookie') ?? '', /^random-voice-device=d-[0-9a-f-]{36}; Path=\/; HttpOnly; SameSite=Lax/);
});

test('a match gives both a voice-only token: audio room, microphone only, a nickname', async () => {
  await match(request('/api/match', DEVICE_A));
  const body = await (await match(request('/api/match', DEVICE_B))).json();
  assert.equal(body.status, 'matched');
  const { claims } = decodeToken(body.token);
  assert.equal(claims.maxResolution, 'audio');
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['microphone'] });
  assert.equal(claims.sub, identityOf(DEVICE_B));
  // The identity is not the cookie value, and the name is the nickname.
  assert.ok(!claims.sub.includes(DEVICE_B));
  assert.equal(claims.name, body.nickname);
  assert.match(body.nickname, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.match(JSON.parse(claims.metadata!).colour, /^#[0-9a-f]{6}$/);
  // A's token is for the same room; the nickname is the same on renewal.
  const a = await (await match(request('/api/match', DEVICE_A))).json();
  assert.equal(decodeToken(a.token).claims.room, claims.room);
  const renewed = decodeToken((await (await token(request('/api/token', DEVICE_A))).json()).token).claims;
  assert.equal(renewed.name, a.nickname);
});

test('no cookie or no match gets no token', async () => {
  assert.equal((await token(request('/api/token', null))).status, 404);
  assert.equal((await token(request('/api/token', DEVICE_C))).status, 404);
});

test('Report removes the stranger with a ban and keeps their device and address out of matching', async () => {
  const rest = fakeRest();
  await match(request('/api/match', DEVICE_A, '203.0.113.1'));
  const b = await (await match(request('/api/match', DEVICE_B, '203.0.113.2'))).json();
  const room = decodeToken(b.token).claims.room;
  assert.equal((await report(request('/api/report', DEVICE_B, '203.0.113.2'))).status, 204);
  assert.deepEqual(rest.removed, [[room, identityOf(DEVICE_A), { ban: true }]]);
  assert.equal((await match(request('/api/match', DEVICE_A, '203.0.113.9'))).status, 403);
  // A new cookie from the same address is refused too.
  assert.equal((await match(request('/api/match', null, '203.0.113.1'))).status, 403);
  // Nobody to report without a match; a stranger who already left is fine.
  assert.equal((await report(request('/api/report', DEVICE_C))).status, 404);
});

test('a reported stranger who already left is banned all the same', async () => {
  fakeRest('not_found');
  await match(request('/api/match', DEVICE_A));
  await match(request('/api/match', DEVICE_B));
  assert.equal((await report(request('/api/report', DEVICE_B))).status, 204);
  assert.equal((await match(request('/api/match', DEVICE_A))).status, 403);
});
