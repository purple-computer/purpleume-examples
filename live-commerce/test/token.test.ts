import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, host, request, viewer } from './helpers';
import { POST as join } from '../app/api/join/route';
import { POST as token, TTL } from '../app/api/token/route';

beforeEach(() => void freshKv());

test('the host goes on camera; viewers only watch and comment', async () => {
  const h = decodeToken((await (await token(request('/api/token', host))).json()).token).claims;
  assert.equal(h.room, 'shop-test');
  assert.equal(h.sub, 'host-h1');
  assert.equal(h.exp - h.iat, TTL);
  assert.deepEqual(h.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  const v = decodeToken((await (await token(request('/api/token', viewer))).json()).token).claims;
  assert.equal(v.sub, 'viewer-v1');
  assert.equal(v.name, 'Vic');
  assert.deepEqual(v.grants, { publish: false, subscribe: true, sources: [], message: true });
});

test('no session gets no token; the host passcode is checked', async () => {
  assert.equal((await token(request('/api/token', null))).status, 401);
  assert.deepEqual(await (await join(request('/api/join', null, { name: 'Hana', passcode: 'studio door 42 open' }))).json(), { role: 'host', name: 'Hana' });
  assert.equal((await join(request('/api/join', null, { name: 'Eve', passcode: 'studio door 42' }))).status, 403);
  assert.deepEqual(await (await join(request('/api/join', null, { name: 'Vic' }))).json(), { role: 'viewer', name: 'Vic' });
});

test('a host passcode shorter than 12 characters lets nobody host', async () => {
  const saved = process.env.HOST_PASSCODE;
  process.env.HOST_PASSCODE = 'short';
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal((await join(request('/api/join', null, { name: 'Hana', passcode: 'short' }))).status, 403);
  } finally {
    process.env.HOST_PASSCODE = saved;
    console.error = err;
  }
});
