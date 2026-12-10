import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.AGENT_PASSCODE = 'agent passcode for tests';

const { app } = await import('../lib/app.ts');
const { setRest } = await import('../lib/purpleume.ts');
const { seal, unseal } = await import('../lib/seal.ts');

// A stand-in for the REST API: the rooms the agent closed.
const closed: string[] = [];
setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as never);

function call(path: string, body?: unknown, session?: string, method = 'POST'): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`https://tours.example${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

async function agent(): Promise<string> {
  return (await (await call('/api/agent/sign-in', { name: 'Mia', passcode: 'agent passcode for tests' })).json()).session;
}
async function newTour(session: string): Promise<{ tour: string; link: string; address: string }> {
  return (await call('/api/tours', { address: '12 Rose Street, flat 3' }, session)).json();
}

test('GET /healthz answers 200', async () => {
  const res = await app(new Request('https://tours.example/healthz'));
  assert.equal(res.status, 200);
});

test('the agent signs in with the passcode and a name', async () => {
  assert.equal((await call('/api/agent/sign-in', { name: 'Mia', passcode: 'wrong passcode, sorry' })).status, 403);
  assert.equal((await call('/api/agent/sign-in', { name: ' ', passcode: 'agent passcode for tests' })).status, 400);
  assert.match(await agent(), /^[\w-]+\.[\w-]{43}$/);
});

test('only an agent makes tours; the link carries the tour after the #', async () => {
  assert.equal((await call('/api/tours', { address: '12 Rose Street' })).status, 401);
  const a = await agent();
  assert.equal((await call('/api/tours', { address: '' }, a)).status, 400);
  const { tour, link, address } = await newTour(a);
  assert.equal(address, '12 Rose Street, flat 3');
  assert.equal(link, `https://tours.example/#${tour}`);
});

test("the agent's token: camera, microphone and messages, 720p, in the tour's room", async () => {
  const a = await agent();
  const { tour } = await newTour(a);
  const { token } = await (await call('/api/token', { tour }, a)).json();
  const c = claims(token);
  assert.match(c.room, /^tour-[0-9a-f]{12}$/);
  assert.match(c.sub, /^agent-/);
  assert.equal(c.name, 'Mia');
  assert.equal(c.metadata, '{"role":"agent"}');
  assert.deepEqual(c.grants.sources, ['camera', 'microphone']);
  assert.equal(c.grants.message, true);
  assert.equal(c.maxResolution, '720p');
});

test("a buyer from the link: the microphone only, no messages, same room and resolution", async () => {
  const a = await agent();
  const { tour } = await newTour(a);
  const agentRoom = claims((await (await call('/api/token', { tour }, a)).json()).token).room;
  const joined = await (await call('/api/tours/join', { tour, name: 'Ben' })).json();
  assert.equal(joined.address, '12 Rose Street, flat 3');
  const c = claims((await (await call('/api/token', {}, joined.session)).json()).token);
  assert.equal(c.room, agentRoom);
  assert.match(c.sub, /^buyer-/);
  assert.equal(c.metadata, '{"role":"buyer"}');
  assert.deepEqual(c.grants.sources, ['microphone']);
  assert.equal(c.grants.message, false);
  assert.equal(c.maxResolution, '720p');
});

test('a changed or expired tour link, or no session, gets nothing', async () => {
  const a = await agent();
  const { tour } = await newTour(a);
  const changed = tour.replace(/^./, (ch) => (ch === 'e' ? 'f' : 'e'));
  assert.equal((await call('/api/tours/join', { tour: changed, name: 'Ben' })).status, 404);
  const old = seal('tour', { room: 'tour-000000000000', address: 'x' }, 60, Date.now() - 120_000);
  assert.equal((await call('/api/tours/join', { tour: old, name: 'Ben' })).status, 404);
  assert.equal((await call('/api/token', { tour })).status, 401);
  // A buyer's session is not an agent's: it cannot make tours or end them.
  const { session } = await (await call('/api/tours/join', { tour, name: 'Ben' })).json();
  assert.equal((await call('/api/tours', { address: 'x' }, session)).status, 401);
  assert.equal((await call('/api/tours/end', { tour }, session)).status, 401);
});

test('a sealed tour is not a session, and the other way round', async () => {
  const a = await agent();
  const { tour } = await newTour(a);
  assert.equal(unseal('session', tour), null);
  assert.equal(unseal('tour', a), null);
});

test('the agent ends the tour: the room is closed', async () => {
  const a = await agent();
  const { tour } = await newTour(a);
  const room = claims((await (await call('/api/token', { tour }, a)).json()).token).room;
  assert.equal((await call('/api/tours/end', { tour }, a)).status, 200);
  assert.deepEqual(closed.at(-1), room);
});

test('without the passcode setting, the server says what to set', async () => {
  const saved = process.env.AGENT_PASSCODE;
  process.env.AGENT_PASSCODE = 'short';
  const res = await call('/api/agent/sign-in', { name: 'Mia', passcode: 'short' });
  process.env.AGENT_PASSCODE = saved;
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /AGENT_PASSCODE/);
});
