import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
delete process.env.PLAN_MAX_RESOLUTION;
const { POST, parse } = await import('../api/token.js');
const { GET: listRooms } = await import('../api/rooms.js');
const { resolutionFor } = await import('../lib/rooms.js');

let n = 0;
async function join(body) {
  const res = await POST(new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` },
    body: JSON.stringify(body),
  }));
  return { status: res.status, ...(await res.json()) };
}
const claimsOf = (r) => decodeToken(r.token).claims;
function withPlan(value, fn) {
  return async () => {
    process.env.PLAN_MAX_RESOLUTION = value;
    try { await fn(); } finally { delete process.env.PLAN_MAX_RESOLUTION; }
  };
}

test('a voice room: maxResolution audio and the microphone only', async () => {
  const r = await join({ room: 'support-line', name: 'Ana' });
  assert.equal(r.status, 200);
  assert.equal(r.maxResolution, 'audio');
  const c = claimsOf(r);
  assert.equal(c.room, 'support-line');
  assert.equal(c.maxResolution, 'audio');
  assert.deepEqual(c.grants.sources, ['microphone']);
});

test('a standard room: 720p with the camera and the microphone', async () => {
  const c = claimsOf(await join({ room: 'standup', name: 'Ana' }));
  assert.equal(c.maxResolution, '720p');
  assert.deepEqual(c.grants.sources, ['camera', 'microphone']);
});

test('a high room is lowered to 720p unless the plan allows 1080p', async () => {
  assert.equal(claimsOf(await join({ room: 'design-review', name: 'Ana' })).maxResolution, '720p');
});

test('with PLAN_MAX_RESOLUTION=1080p a high room gets 1080p', withPlan('1080p', async () => {
  assert.equal(claimsOf(await join({ room: 'design-review', name: 'Ana' })).maxResolution, '1080p');
  // A higher plan does not raise the other rooms.
  assert.equal(claimsOf(await join({ room: 'standup', name: 'Ana' })).maxResolution, '720p');
  assert.equal(claimsOf(await join({ room: 'support-line', name: 'Ana' })).maxResolution, 'audio');
}));

test('the request cannot choose the resolution', async () => {
  const r = await join({ room: 'standup', name: 'Ana', maxResolution: '1080p' });
  assert.equal(claimsOf(r).maxResolution, '720p');
});

test('every token of one room carries the same value, on reconnect too', async () => {
  const a = await join({ room: 'standup', name: 'Ana' });
  const b = await join({ room: 'standup', name: 'Ben' });
  const again = await join({ room: 'standup', name: 'Ana', seat: a.seat });
  assert.equal(claimsOf(again).sub, claimsOf(a).sub);
  assert.deepEqual(new Set([a, b, again].map((r) => claimsOf(r).maxResolution)), new Set(['720p']));
  assert.equal((await join({ room: 'design-review', name: 'Ana', seat: a.seat })).status, 400);
});

test('only the rooms of the list get a token', async () => {
  assert.equal((await join({ room: 'somewhere-else', name: 'Ana' })).status, 404);
  assert.equal((await join({ room: 'toString', name: 'Ana' })).status, 404);
  assert.ok(parse({ room: 'standup', name: '' }).error);
  assert.equal(resolutionFor('nope'), null);
});

test('the room list shows what each room\'s tokens carry', withPlan('1080p', async () => {
  const { rooms } = await (await listRooms()).json();
  assert.deepEqual(rooms.map((r) => [r.name, r.maxResolution]), [['support-line', 'audio'], ['standup', '720p'], ['design-review', '1080p']]);
}));

test('a wrong PLAN_MAX_RESOLUTION answers 500 and says what to set', withPlan('4k', async () => {
  const r = await join({ room: 'standup', name: 'Ana' });
  assert.equal(r.status, 500);
  assert.match(r.error, /PLAN_MAX_RESOLUTION/);
}));
