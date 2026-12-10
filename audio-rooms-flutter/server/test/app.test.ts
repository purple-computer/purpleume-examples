import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';

const { app } = await import('../lib/app.ts');
const { MemoryKv, setKv } = await import('../lib/kv.ts');
const { setRest } = await import('../lib/purpleume.ts');
const { roleOf, split, topicOf } = await import('../lib/stage.ts');
const { idOfRoom, newTalkId, roomOf } = await import('../lib/talks.ts');

// A stand-in for the REST API: who is in which room, and what the host did.
const people = new Map<string, { identity: string; name?: string; metadata?: string }[]>();
const calls: string[] = [];
setRest({
  rooms: {
    listAll: async function* () {
      for (const name of people.keys()) yield { name } as never;
    },
  },
  participants: {
    list: async (room: string) => ({ data: people.get(room) ?? [] }),
    mute: async (room: string, identity: string, req: { muted: boolean }) => void calls.push(`mute ${room} ${identity} ${req.muted}`),
    remove: async (room: string, identity: string, p: { ban?: boolean }) => void calls.push(`remove ${room} ${identity} ${p.ban}`),
  },
} as never);

function call(method: string, path: string, session?: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

async function host(): Promise<string> {
  return (await (await call('POST', '/api/host/sign-in', undefined, { passcode: 'host passcode for tests' })).json()).session;
}
async function listener(id: string, name = 'Ada'): Promise<{ session: string; identity: string }> {
  return (await call('POST', `/api/talks/${id}/listen`, undefined, { name })).json();
}

test('talk ids: made by this server, and found back from the room name', () => {
  const id = newTalkId();
  const room = roomOf(id)!;
  assert.match(room, /^talk-[a-z0-9]{10}$/);
  assert.equal(idOfRoom(room), id);
  assert.equal(roomOf(`${id.slice(0, 10)}-AAAAAAAAAAAA`), null);
  assert.equal(idOfRoom('meet-abc'), null);
});

test('the role and the topic come from the metadata', () => {
  assert.equal(roleOf('{"role":"host","topic":"Jazz"}'), 'host');
  assert.equal(roleOf('{"role":"admin"}'), 'listener');
  assert.equal(roleOf('not json'), 'listener');
  assert.equal(topicOf('{"role":"host","topic":"Jazz"}'), 'Jazz');
  const { stage, audience } = split([{ metadata: '{"role":"speaker"}' }, { metadata: undefined }]);
  assert.equal(stage.length, 1);
  assert.equal(audience.length, 1);
});

test('only the host creates talks and gets the host token, audio only, with the topic', async () => {
  setKv(new MemoryKv());
  assert.equal((await call('POST', '/api/host/sign-in', undefined, { passcode: 'nope' })).status, 403);
  assert.equal((await call('POST', '/api/talks')).status, 401);
  const h = await host();
  const { id } = await (await call('POST', '/api/talks', h)).json();
  const res = await (await call('POST', `/api/talks/${id}/token`, h, { topic: 'Jazz on Fridays' })).json();
  assert.equal(res.role, 'host');
  const c = claims(res.token);
  assert.equal(c.room, roomOf(id));
  assert.equal(c.sub, 'host');
  assert.equal(c.metadata, '{"role":"host","topic":"Jazz on Fridays"}');
  assert.match(JSON.stringify(c), /audio/);
  assert.match(JSON.stringify(c), /microphone/);
});

test('a listener only receives; an invitation makes a speaker once, and back to the audience mutes', async () => {
  setKv(new MemoryKv());
  calls.length = 0;
  const h = await host();
  const { id } = await (await call('POST', '/api/talks', h)).json();
  const room = roomOf(id)!;
  const me = await listener(id);

  const asListener = await (await call('POST', `/api/talks/${id}/token`, me.session, {})).json();
  assert.equal(asListener.role, 'listener');
  const lc = claims(asListener.token);
  assert.equal(lc.sub, me.identity);
  assert.equal(lc.metadata, '{"role":"listener"}');
  assert.doesNotMatch(JSON.stringify(lc), /microphone/);

  // Raise the hand; the host sees it while the listener is in the room.
  people.set(room, [{ identity: me.identity, name: 'Ada', metadata: '{"role":"listener"}' }]);
  await call('POST', `/api/talks/${id}/hand`, me.session, { up: true });
  const hands = (await (await call('GET', `/api/talks/${id}/hands`, h)).json()).hands;
  assert.deepEqual(hands.map((x: { identity: string }) => x.identity), [me.identity]);
  assert.equal((await call('GET', `/api/talks/${id}/hands`, me.session)).status, 401);

  // Invite: the mute is lifted, the hand goes down, the invitation waits.
  assert.equal((await call('POST', `/api/talks/${id}/invite`, h, { identity: me.identity })).status, 200);
  assert.deepEqual(calls, [`mute ${room} ${me.identity} false`]);
  const state = await (await call('GET', `/api/talks/${id}/me`, me.session)).json();
  assert.equal(state.hand, false);
  assert.ok(state.invite);

  const asSpeaker = await (await call('POST', `/api/talks/${id}/token`, me.session, { invite: state.invite })).json();
  assert.equal(asSpeaker.role, 'speaker');
  assert.match(JSON.stringify(claims(asSpeaker.token)), /microphone/);
  assert.equal((await (await call('GET', `/api/talks/${id}/me`, me.session)).json()).invite, null);

  // Someone else with the same invitation is a listener.
  const eve = await listener(id, 'Eve');
  assert.equal((await (await call('POST', `/api/talks/${id}/token`, eve.session, { invite: state.invite })).json()).role, 'listener');

  // Back to the audience: the server mutes first, then the app joins again.
  await call('POST', `/api/talks/${id}/audience`, h, { identity: me.identity });
  assert.equal(calls.at(-1), `mute ${room} ${me.identity} true`);
  assert.equal((await (await call('GET', `/api/talks/${id}/me`, me.session)).json()).audience, true);
});

test('mute, remove and ban go to the REST API; the host cannot act on itself', async () => {
  setKv(new MemoryKv());
  calls.length = 0;
  const h = await host();
  const { id } = await (await call('POST', '/api/talks', h)).json();
  await call('POST', `/api/talks/${id}/mute`, h, { identity: 'l-1', muted: true });
  await call('POST', `/api/talks/${id}/remove`, h, { identity: 'l-2', ban: true });
  assert.deepEqual(calls, [`mute ${roomOf(id)} l-1 true`, `remove ${roomOf(id)} l-2 true`]);
  assert.equal((await call('POST', `/api/talks/${id}/remove`, h, { identity: 'host' })).status, 400);
  const me = await listener(id);
  assert.equal((await call('POST', `/api/talks/${id}/remove`, me.session, { identity: 'l-2' })).status, 401);
});

test('the live talks: rooms of this app with the host topic, the stage and the audience count', async () => {
  people.clear();
  const id = newTalkId();
  people.set(roomOf(id)!, [
    { identity: 'host', name: 'Host', metadata: '{"role":"host","topic":"Jazz"}' },
    { identity: 'l-1', name: 'Ada', metadata: '{"role":"speaker"}' },
    { identity: 'l-2', name: 'Bo', metadata: '{"role":"listener"}' },
  ]);
  people.set('other-room', []);
  const talks = (await (await call('GET', '/api/talks')).json()).talks;
  assert.deepEqual(talks, [{ id, topic: 'Jazz', speakers: ['Host', 'Ada'], listeners: 1 }]);
});

test('a session of another talk or none opens nothing', async () => {
  const a = newTalkId();
  const b = newTalkId();
  const me = await listener(a);
  assert.equal((await call('POST', `/api/talks/${b}/token`, me.session, {})).status, 401);
  assert.equal((await call('POST', `/api/talks/${b}/hand`, me.session, { up: true })).status, 401);
  assert.equal((await call('POST', `/api/talks/abc/token`, me.session, {})).status, 404);
  assert.equal((await call('POST', `/api/talks/${a}/listen`, undefined, { name: '' })).status, 400);
});
