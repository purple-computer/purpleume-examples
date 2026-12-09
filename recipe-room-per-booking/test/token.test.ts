import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, params, request } from './helpers';
import { createBooking } from '../lib/bookings';
import type { MemoryKv } from '../lib/kv';
import { POST as token } from '../app/api/bookings/[id]/token/route';
import { POST as book } from '../app/api/bookings/route';

let kv: MemoryKv;
beforeEach(() => {
  kv = freshKv();
});
const MIN = 60_000;

test('the host and the client get a token for booking-<id> that ends with the slot', async () => {
  const b = await createBooking(kv, 'ana', Date.now() - MIN, 30);
  for (const user of ['ana', 'tess']) {
    const res = await token(request(`/api/bookings/${b.id}/token`, user), params(b.id));
    assert.equal(res.status, 200);
    const { claims } = decodeToken((await res.json()).token);
    assert.equal(claims.room, `booking-${b.id}`);
    assert.equal(claims.sub, `user-${user}`);
    // About 29 minutes: the rest of the slot.
    assert.ok(Math.abs(claims.exp - claims.iat - 29 * 60) <= 2, `ttl ${claims.exp - claims.iat}`);
  }
});

test('someone else gets 404, nobody signed in 401', async () => {
  const b = await createBooking(kv, 'ana', Date.now(), 30);
  assert.equal((await token(request(`/api/bookings/${b.id}/token`, 'bo'), params(b.id))).status, 404);
  assert.equal((await token(request(`/api/bookings/${b.id}/token`, null), params(b.id))).status, 401);
  assert.equal((await token(request('/api/bookings/zzzz/token', 'ana'), params('zzzz'))).status, 404);
});

test('the window: refused before ten minutes ahead, open from then, refused after the end', async () => {
  const early = await createBooking(kv, 'ana', Date.now() + 11 * MIN, 30);
  assert.equal((await token(request('/x', 'ana'), params(early.id))).status, 403);
  const soon = await createBooking(kv, 'ana', Date.now() + 9 * MIN, 30);
  assert.equal((await token(request('/x', 'ana'), params(soon.id))).status, 200);
  const over = await createBooking(kv, 'ana', Date.now() - 31 * MIN, 30);
  assert.equal((await token(request('/x', 'ana'), params(over.id))).status, 410);
});

test('a token near the end is still valid for the 60 seconds tokens need at least', async () => {
  const b = await createBooking(kv, 'ana', Date.now() - 30 * MIN + 10_000, 30);
  const { claims } = decodeToken((await (await token(request('/x', 'ana'), params(b.id))).json()).token);
  assert.equal(claims.exp - claims.iat, 60);
});

test('clients book the tutor; the tutor cannot book, and bad input is refused', async () => {
  const ok = await book(request('/api/bookings', 'bo', { startsAt: Date.now(), minutes: 15 }));
  assert.equal(ok.status, 200);
  assert.equal((await book(request('/api/bookings', 'tess', { startsAt: Date.now(), minutes: 15 }))).status, 403);
  assert.equal((await book(request('/api/bookings', 'bo', { startsAt: Date.now(), minutes: 0 }))).status, 400);
  assert.equal((await book(request('/api/bookings', 'bo', { startsAt: Date.now() - 3600_000, minutes: 15 }))).status, 400);
  assert.equal((await book(request('/api/bookings', null, { startsAt: Date.now(), minutes: 15 }))).status, 401);
});
