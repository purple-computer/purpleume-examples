import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.DEMO_PASSCODE = 'demo passcode for tests';

import { accessOf, roomsOf } from '../lib/access';
import { tokenFor } from '../lib/purpleume';
import { authorizeDemo } from '../lib/users';

const ada = { id: 'u_ada', email: 'ada@example.com', name: 'Ada' };
const cyd = { id: 'u_cyd', email: 'cyd@example.com', name: 'Cyd' };

test('the Credentials provider accepts a demo user with the passcode only', () => {
  assert.deepEqual(authorizeDemo({ email: ' Ada@Example.com ', password: 'demo passcode for tests' }), ada);
  assert.equal(authorizeDemo({ email: 'ada@example.com', password: 'wrong' }), null);
  assert.equal(authorizeDemo({ email: 'eve@example.com', password: 'demo passcode for tests' }), null);
  assert.equal(authorizeDemo({}), null);
});

test('room access comes from the table, by e-mail', () => {
  assert.equal(accessOf('ADA@example.com', 'board')?.publish, true);
  assert.equal(accessOf('cyd@example.com', 'design-review')?.publish, false);
  assert.equal(accessOf('cyd@example.com', 'board'), undefined);
  assert.equal(accessOf(null, 'board'), undefined);
  assert.deepEqual(roomsOf('cyd@example.com').map((r) => r.id), ['design-review']);
});

test('no session is 401, an unknown room 404, no access row 403', () => {
  assert.equal(tokenFor(undefined, 'design-review').status, 401);
  assert.equal(tokenFor({ email: 'ada@example.com' }, 'design-review').status, 401);
  assert.equal(tokenFor(ada, 'lobby').status, 404);
  assert.equal(tokenFor(cyd, 'board').status, 403);
  assert.equal(tokenFor({ id: 'gh-1', email: 'someone@example.com' }, 'design-review').status, 403);
});

test("the token: the Auth.js user id as identity, the room's grants from the access row", () => {
  const r = tokenFor(ada, 'design-review');
  assert.equal(r.status, 200);
  const c = decodeToken((r as { token: string }).token).claims;
  assert.equal(c.room, 'room-design-review');
  assert.equal(c.sub, 'user-u_ada');
  assert.equal(c.name, 'Ada');
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.ok(c.exp - c.iat <= 600);

  const w = tokenFor(cyd, 'design-review') as { token: string; publish: boolean };
  assert.equal(w.publish, false);
  assert.deepEqual(decodeToken(w.token).claims.grants, { publish: false, subscribe: true, message: false });

  // An id from an OAuth provider is made safe for an identity.
  const gh = tokenFor({ id: 'a b/c', email: 'ada@example.com' }, 'board') as { token: string };
  assert.equal(decodeToken(gh.token).claims.sub, 'user-a_b_c');
});
