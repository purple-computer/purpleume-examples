import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'backstage pass 2026';
process.env.MEET_ROOM = 'meet-test';

const { MemoryKv, setKv } = await import('../lib/kv.mjs');
const { setRest } = await import('../lib/purpleume.mjs');
const { handle } = await import('../lib/routes.mjs');
const { JOIN_WINDOW_MS, tick, issueTickets, redeem } = await import('../lib/meeting.mjs');

let store;
let inRoom; // identities the stand-in reports in the room
let removed;

beforeEach(() => {
  store = new MemoryKv();
  setKv(store);
  inRoom = [];
  removed = [];
  setRest({
    participants: {
      list: async () => ({ data: inRoom.map((identity) => ({ identity })) }),
      remove: async (room, identity, params) => void removed.push([room, identity, params]),
    },
  });
});

function call(path, bearer, body, method = body === undefined ? 'GET' : 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return handle(new Request(`http://127.0.0.1:3001${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined }));
}
const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
const hostSession = async () => (await (await call('/api/host', null, { passcode: 'backstage pass 2026' })).json()).session;

test('the staff sign in with the passcode, and only then reach their routes', async () => {
  assert.equal((await call('/api/host', null, { passcode: 'nope' })).status, 403);
  assert.equal((await call('/api/host/state', null)).status, 401);
  assert.equal((await call('/api/host/state', '123.abc')).status, 401);
  const session = await hostSession();
  assert.equal((await call('/api/host/state', session)).status, 200);
  const t = claims((await (await call('/api/host/token', session, {})).json()).token);
  assert.equal(t.sub, 'talent');
  assert.equal(t.room, 'meet-test');
});

test('the staff issue tickets and see their codes', async () => {
  const session = await hostSession();
  assert.equal((await call('/api/host/tickets', session, { count: 2, turnSeconds: 20 })).status, 200);
  assert.equal((await call('/api/host/tickets', session, { count: 2, turnSeconds: 5 })).status, 400);
  const { tickets } = await (await call('/api/host/tickets', session)).json();
  assert.equal(tickets.length, 2);
  assert.match(tickets[0].code, /^[0-9a-f-]{36}$/);
});

test('a fan redeems a ticket, gets no token before the turn, and the token at it', async () => {
  const [t] = await issueTickets(store, 1, 20);
  assert.equal((await call('/api/redeem', null, { code: 'not-a-code', name: 'Mia' })).status, 404);
  assert.equal((await call('/api/redeem', null, { code: t.code, name: ' ' })).status, 400);
  assert.equal((await (await call('/api/redeem', null, { code: t.code, name: 'Mia' })).json()).status, 'queued');
  // Paused: nobody is called, so no token yet.
  await store.set('paused', true);
  assert.equal((await (await call('/api/turn', t.code)).json()).position, 1);
  assert.equal((await call('/api/token', t.code, {})).status, 403);
  await store.set('paused', false);
  const turn = await (await call('/api/turn', t.code)).json();
  assert.equal(turn.status, 'called');
  const c = claims((await (await call('/api/token', t.code, {})).json()).token);
  assert.equal(c.sub, `fan-${t.id}`);
  assert.equal(c.name, 'Mia');
  assert.equal(c.exp - c.iat, 60);
  assert.equal(c.moderation, true);
  assert.deepEqual(c.grants.sources, ['camera', 'microphone']);
  assert.equal((await call('/api/turn', 'x')).status, 401);
});

test('the countdown starts only when the fan is in the room, and the next fan is called on time', async () => {
  const [a, b] = await issueTickets(store, 2, 20);
  await redeem(store, a, 'Ann');
  await redeem(store, b, 'Bo');
  let now = 1_000_000;
  assert.equal((await tick(store, now)).status, 'called');
  now += 3000;
  assert.equal((await tick(store, now)).status, 'called', 'not in the room yet');
  inRoom = [`fan-${a.id}`];
  now += 3000;
  const live = await tick(store, now);
  assert.equal(live.status, 'live');
  assert.equal(live.endsAt, now + 20_000);
  now = live.endsAt;
  const next = await tick(store, now);
  assert.equal(next.id, b.id);
  assert.deepEqual(removed, [['meet-test', `fan-${a.id}`, { ban: true }]]);
  assert.equal((await (await call('/api/redeem', null, { code: a.code, name: 'Ann' })).status), 410);
});

test('a fan who does not join in time keeps the ticket', async () => {
  const [a] = await issueTickets(store, 1, 20);
  await redeem(store, a, 'Ann');
  await tick(store, 0);
  assert.equal(await tick(store, JOIN_WINDOW_MS + 5000), null);
  assert.equal((await (await call('/api/turn', a.code)).json()).status, 'unused');
  assert.equal((await (await call('/api/redeem', null, { code: a.code, name: 'Ann' })).json()).status, 'queued');
});

test('pause, resume, and End this turn now', async () => {
  const session = await hostSession();
  const [a] = await issueTickets(store, 1, 20);
  await redeem(store, a, 'Ann');
  assert.equal((await call('/api/host/control', session, { action: 'end' })).status, 404);
  assert.equal((await (await call('/api/host/control', session, { action: 'pause' })).json()).paused, true);
  assert.equal((await (await call('/api/host/state', session)).json()).current, null);
  await call('/api/host/control', session, { action: 'resume' });
  assert.equal((await (await call('/api/host/state', session)).json()).current.name, 'Ann');
  assert.equal((await call('/api/host/control', session, { action: 'end' })).status, 200);
  assert.deepEqual(removed.map((r) => r[1]), [`fan-${a.id}`]);
  assert.equal((await call('/api/host/control', session, { action: 'dance' })).status, 400);
});

test('a short HOST_PASSCODE signs nobody in, and says what to set', async () => {
  const saved = process.env.HOST_PASSCODE;
  process.env.HOST_PASSCODE = 'short';
  try {
    const res = await call('/api/host', null, { passcode: 'short' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /HOST_PASSCODE/);
  } finally {
    process.env.HOST_PASSCODE = saved;
  }
});
