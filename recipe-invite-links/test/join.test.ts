import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, request } from './helpers';
import { createInvite, type Kind } from '../lib/invites';
import type { MemoryKv } from '../lib/kv';
import { POST as join } from '../app/api/join/route';

let kv: MemoryKv;
beforeEach(() => {
  kv = freshKv();
});
const make = (kind: Kind = 'speaker', maxGuests = 2, hours = 1) => createInvite(kv, { title: 'Review', hours, maxGuests, kind });

test('each guest gets their own identity in the link room, with the link grants', async () => {
  const invite = await make('speaker');
  const a = await (await join(request('/api/join', { code: invite.code, name: 'Ana' }))).json();
  const b = await (await join(request('/api/join', { code: invite.code, name: 'Bo' }))).json();
  const ca = decodeToken(a.token).claims;
  const cb = decodeToken(b.token).claims;
  assert.equal(ca.room, invite.room);
  assert.equal(ca.name, 'Ana');
  assert.match(ca.sub, new RegExp(`^guest-${invite.id}-[0-9a-f]{8}$`));
  assert.notEqual(ca.sub, cb.sub);
  assert.deepEqual(ca.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.ok(ca.exp - ca.iat <= 300);
});

test('a watch-only link mints publish false', async () => {
  const invite = await make('watch');
  const { token } = await (await join(request('/api/join', { code: invite.code, name: 'Ana' }))).json();
  assert.equal(decodeToken(token).claims.grants?.publish, false);
});

test('the guest limit counts new guests, not reconnects', async () => {
  const invite = await make('speaker', 1);
  const first = await (await join(request('/api/join', { code: invite.code, name: 'Ana' }))).json();
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'Bo' }))).status, 403);
  const again = await join(request('/api/join', { code: invite.code, name: 'Ana', seat: first.seat }));
  assert.equal(again.status, 200);
  assert.equal(decodeToken((await again.json()).token).claims.sub, decodeToken(first.token).claims.sub);
});

test('a revoked or expired link refuses new guests and reconnects alike', async () => {
  const invite = await make();
  const first = await (await join(request('/api/join', { code: invite.code, name: 'Ana' }))).json();
  await kv.set(`invite:${invite.id}`, { ...invite, revoked: true });
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'Bo' }))).status, 410);
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'Ana', seat: first.seat }))).status, 410);
  const old = await createInvite(kv, { title: 'Old', hours: 1, maxGuests: 2, kind: 'speaker' }, Date.now() - 2 * 3600_000);
  assert.equal((await join(request('/api/join', { code: old.code, name: 'Ana' }))).status, 410);
});

test('unknown codes, forged seats, seats of another link and bad names are refused', async () => {
  const invite = await make();
  const other = await make();
  const seat = (await (await join(request('/api/join', { code: other.code, name: 'Ana' }))).json()).seat;
  assert.equal((await join(request('/api/join', { code: '00000000-0000-4000-8000-000000000000', name: 'Ana' }))).status, 404);
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'Ana', seat }))).status, 400);
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'Ana', seat: `guest-${invite.id}-12345678.forged` }))).status, 400);
  assert.equal((await join(request('/api/join', { code: invite.code, name: '' }))).status, 400);
  assert.equal((await join(request('/api/join', { code: invite.code, name: 'a\nb' }))).status, 400);
});
