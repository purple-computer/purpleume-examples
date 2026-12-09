import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, params, request } from './helpers';
import { byId, createInvite } from '../lib/invites';
import type { MemoryKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { POST as create } from '../app/api/invites/route';
import { POST as revoke } from '../app/api/invites/[id]/revoke/route';
import { POST as hostToken } from '../app/api/invites/[id]/host-token/route';
import { POST as signIn } from '../app/api/host/route';

let kv: MemoryKv;
let removed: string[][];
beforeEach(() => {
  kv = freshKv();
  removed = [];
});

function standIn(identities: string[]): Rest {
  return {
    participants: {
      list: async () => ({ data: identities.map((identity) => ({ identity })), nextCursor: null }),
      remove: async (room: string, identity: string) => void removed.push([room, identity]),
    },
  } as unknown as Rest;
}

test('only the host creates links, and the link holds the secret code', async () => {
  assert.equal((await create(request('/api/invites', { title: 'Review', hours: 2, maxGuests: 3, kind: 'watch' }))).status, 401);
  const res = await create(request('/api/invites', { title: 'Review', hours: 2, maxGuests: 3, kind: 'watch' }, true));
  assert.equal(res.status, 200);
  const { id, link } = await res.json();
  const invite = await byId(kv, id);
  assert.equal(link, `http://localhost/join/${invite!.code}`);
  assert.equal(invite!.kind, 'watch');
  assert.equal((await create(request('/api/invites', { title: '', hours: 2, maxGuests: 3, kind: 'watch' }, true))).status, 400);
  assert.equal((await create(request('/api/invites', { title: 'x', hours: 2, maxGuests: 30, kind: 'watch' }, true))).status, 400);
});

test("revoking marks the link and removes that link's guests only", async () => {
  const invite = await createInvite(kv, { title: 'Review', hours: 1, maxGuests: 5, kind: 'speaker' });
  setRest(standIn(['host', `guest-${invite.id}-aaaaaaaa`, 'guest-ffffffff-bbbbbbbb']));
  const res = await revoke(request(`/api/invites/${invite.id}/revoke`, undefined, true), params(invite.id));
  assert.deepEqual(await res.json(), { revoked: true, removed: [`guest-${invite.id}-aaaaaaaa`] });
  assert.deepEqual(removed, [[invite.room, `guest-${invite.id}-aaaaaaaa`]]);
  assert.equal((await byId(kv, invite.id))!.revoked, true);
  assert.equal((await revoke(request(`/api/invites/${invite.id}/revoke`), params(invite.id))).status, 401);
});

test('the host token is for the link room, for the host only', async () => {
  const invite = await createInvite(kv, { title: 'Review', hours: 1, maxGuests: 5, kind: 'speaker' });
  const res = await hostToken(request(`/api/invites/${invite.id}/host-token`, undefined, true), params(invite.id));
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, invite.room);
  assert.equal(claims.sub, 'host');
  assert.equal((await hostToken(request(`/api/invites/${invite.id}/host-token`), params(invite.id))).status, 401);
});

test('the host signs in with the passcode', async () => {
  assert.equal((await signIn(request('/api/host', { passcode: 'wrong' }))).status, 403);
  const ok = await signIn(request('/api/host', { passcode: 'correct-horse-battery' }));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie') ?? '', /^invite-links-host=\d+\./);
});
