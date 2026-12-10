import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TECH_PASSCODE = 'tech passcode for tests';
process.env.EXPERT_PASSCODE = 'expert passcode for tests';

const { app } = await import('../lib/app.ts');
const { setRest } = await import('../lib/purpleume.ts');

// A stand-in for the REST API: who is in which room, and the rooms closed.
const people = new Map<string, { identity: string; name?: string; metadata?: string }[]>();
const closed: string[] = [];
setRest({
  rooms: {
    listAll: async function* () {
      for (const name of people.keys()) yield { name } as never;
    },
    close: async (room: string) => void closed.push(room),
  },
  participants: { list: async (room: string) => ({ data: people.get(room) ?? [] }) },
} as never);

function call(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`https://assist.example${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
const signIn = async (role: 'tech' | 'expert', name: string) =>
  (await (await call(`/api/${role}/sign-in`, { name, passcode: `${role} passcode for tests` })).json()).session as string;

test('GET /healthz answers 200', async () => {
  assert.equal((await app(new Request('https://assist.example/healthz'))).status, 200);
});

test('each side signs in with its own passcode', async () => {
  assert.equal((await call('/api/tech/sign-in', { name: 'Tom', passcode: 'expert passcode for tests' })).status, 403);
  assert.equal((await call('/api/expert/sign-in', { name: 'Eva', passcode: 'tech passcode for tests' })).status, 403);
  assert.equal((await call('/api/calls', { job: 'x' })).status, 401);
});

test("the technician's call and token: rear camera and microphone, messages, the job in the metadata", async () => {
  const tech = await signIn('tech', 'Tom');
  assert.equal((await call('/api/calls', { job: '' }, tech)).status, 400);
  const { call: c, job } = await (await call('/api/calls', { job: 'WO-1182 pump P-12 leaking' }, tech)).json();
  assert.equal(job, 'WO-1182 pump P-12 leaking');
  const t = claims((await (await call('/api/token', { call: c }, tech)).json()).token);
  assert.match(t.room, /^assist-[0-9a-f]{12}$/);
  assert.deepEqual(t.grants.sources, ['camera', 'microphone']);
  assert.equal(t.grants.message, true);
  assert.equal(t.metadata, '{"role":"tech","job":"WO-1182 pump P-12 leaking"}');
  assert.equal(t.maxResolution, '720p');
});

test('experts see the open calls from the REST API and join with the microphone only', async () => {
  const tech = await signIn('tech', 'Tom');
  const expert = await signIn('expert', 'Eva');
  const { call: c } = await (await call('/api/calls', { job: 'WO-7 conveyor' }, tech)).json();
  const room = claims((await (await call('/api/token', { call: c }, tech)).json()).token).room;
  people.clear();
  people.set(room, [{ identity: 'tech-1', name: 'Tom', metadata: '{"role":"tech","job":"WO-7 conveyor"}' }]);
  people.set('assist-000000000000', [{ identity: 'expert-9', metadata: '{"role":"expert"}' }]); // no technician: not open
  people.set('standup', [{ identity: 'x', metadata: '{"role":"tech"}' }]); // another app's room

  assert.equal((await call('/api/calls/open', {}, tech)).status, 403);
  const { calls } = await (await call('/api/calls/open', {}, expert)).json();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].technician, 'Tom');
  assert.equal(calls[0].job, 'WO-7 conveyor');
  assert.equal(calls[0].experts, 0);

  const e = claims((await (await call('/api/token', { call: calls[0].call }, expert)).json()).token);
  assert.equal(e.room, room);
  assert.deepEqual(e.grants.sources, ['microphone']);
  assert.equal(e.grants.message, true);
  assert.equal(e.metadata, '{"role":"expert"}');
  assert.equal(e.maxResolution, '720p');
});

test('only technicians start calls; a changed call gets nothing', async () => {
  const expert = await signIn('expert', 'Eva');
  assert.equal((await call('/api/calls', { job: 'x' }, expert)).status, 403);
  const tech = await signIn('tech', 'Tom');
  const { call: c } = await (await call('/api/calls', { job: 'WO-8' }, tech)).json();
  assert.equal((await call('/api/token', { call: `x${c}` }, tech)).status, 404);
  assert.equal((await call('/api/token', { call: c })).status, 401);
});

test('either side ends the call: the room is closed', async () => {
  const tech = await signIn('tech', 'Tom');
  const { call: c } = await (await call('/api/calls', { job: 'WO-9' }, tech)).json();
  const room = claims((await (await call('/api/token', { call: c }, tech)).json()).token).room;
  assert.equal((await call('/api/calls/end', { call: c }, tech)).status, 200);
  assert.equal(closed.at(-1), room);
});
