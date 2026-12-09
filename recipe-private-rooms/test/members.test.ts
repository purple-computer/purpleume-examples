import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { freshKv, params, request } from './helpers';
import { setRest, type Rest } from '../lib/purpleume';
import { POST as members } from '../app/api/rooms/[id]/members/route';
import { POST as token } from '../app/api/rooms/[id]/token/route';

let calls: unknown[][];
function standIn(fail?: string): Rest {
  return {
    participants: {
      remove: async (...args: unknown[]) => {
        calls.push(args);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  } as unknown as Rest;
}

beforeEach(() => {
  freshKv();
  calls = [];
  setRest(standIn());
});

test('the owner removes a member: no more tokens, and out of the call with a ban', async () => {
  const res = await members(request('/api/rooms/design/members', 'ana', { userId: 'bo', member: false }), params('design'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { members: ['ana'], removedFromCall: true });
  assert.deepEqual(calls, [['group-design', 'user-bo', { ban: true }]]);
  assert.equal((await token(request('/api/rooms/design/token', 'bo'), params('design'))).status, 403);
});

test('a member who is not in the call is removed all the same', async () => {
  setRest(standIn('not_found'));
  const res = await members(request('/api/rooms/design/members', 'ana', { userId: 'bo', member: false }), params('design'));
  assert.deepEqual(await res.json(), { members: ['ana'], removedFromCall: false });
});

test('adding a member back gives them tokens again, without a REST call', async () => {
  await members(request('/api/rooms/design/members', 'ana', { userId: 'chen', member: true }), params('design'));
  assert.equal(calls.length, 0);
  assert.equal((await token(request('/api/rooms/design/token', 'chen'), params('design'))).status, 200);
});

test('only the owner may change members, and not themselves', async () => {
  assert.equal((await members(request('/api/rooms/design/members', 'bo', { userId: 'ana', member: false }), params('design'))).status, 403);
  assert.equal((await members(request('/api/rooms/design/members', 'ana', { userId: 'ana', member: false }), params('design'))).status, 400);
  assert.equal((await members(request('/api/rooms/design/members', 'ana', { userId: 'mallory', member: false }), params('design'))).status, 400);
  assert.equal((await members(request('/api/rooms/design/members', null, { userId: 'bo', member: false }), params('design'))).status, 401);
  assert.equal(calls.length, 0);
});
