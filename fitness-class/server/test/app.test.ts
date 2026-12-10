import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { app, type Rest } from '../lib/app.js';

// A well-formed secret for the tests, not a real key.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.INSTRUCTOR_PASSCODE = 'instructor passcode';
process.env.MEMBER_PASSCODE = 'member passcode!!';

function post(path: string, payload: unknown, session?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return new Request(`http://127.0.0.1:3001${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

async function join(passcode: string, name = 'Ada', className = 'morning-hiit') {
  const res = await app(post('/api/join', { class: className, name, passcode }));
  return { status: res.status, body: (await res.json()) as { session: string; identity: string; role: string; error?: string } };
}

/** A REST API that records what the routes ask of it. */
function fakeRest(identities: string[]) {
  const calls: string[] = [];
  const rest = {
    participants: {
      async *listAll(room: string) {
        for (const identity of identities) yield { identity, sid: 'pa_1', joinedAt: '', tracks: [], room } as never;
      },
      async mute(room: string, identity: string, req: { muted: boolean; sources?: readonly string[] }) {
        calls.push(`mute ${room} ${identity} ${req.muted} ${req.sources?.join(',')}`);
      },
      async remove(room: string, identity: string, params?: { ban?: boolean }) {
        calls.push(`remove ${room} ${identity} ban=${params?.ban}`);
      },
    },
    rooms: {
      async close(room: string) {
        calls.push(`close ${room}`);
      },
    },
  } as unknown as Rest;
  return { rest, calls };
}

beforeEach(() => {
  process.env.INSTRUCTOR_PASSCODE = 'instructor passcode';
});

test('the instructor passcode makes the instructor, the member passcode a member', async () => {
  const lead = await join('instructor passcode');
  assert.equal(lead.status, 200);
  assert.equal(lead.body.role, 'instructor');
  assert.equal(lead.body.identity, 'instructor');
  const member = await join('member passcode!!', 'Grace');
  assert.equal(member.body.role, 'member');
  assert.match(member.body.identity, /^member-[0-9a-f]{16}$/);
});

test('a wrong passcode, a bad class or no name is refused', async () => {
  assert.equal((await join('guess guess guess')).status, 403);
  assert.equal((await join('')).status, 403);
  assert.equal((await join('member passcode!!', 'Ada', '../x')).status, 400);
  assert.equal((await join('member passcode!!', '   ')).status, 400);
});

test('the token is for the class room, with the identity and the name of the session', async () => {
  const member = await join('member passcode!!', 'Grace', 'yoga');
  const res = await app(post('/api/token', {}, member.body.session));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const c = claims(((await res.json()) as { token: string }).token);
  assert.equal(c.room, 'fitness-yoga');
  assert.equal(c.sub, member.body.identity);
  assert.equal(c.name, 'Grace');
  const text = JSON.stringify(c);
  assert.match(text, /camera/);
  assert.doesNotMatch(text, /screen/);
});

test('no session, or a changed one: 401', async () => {
  assert.equal((await app(post('/api/token', {}))).status, 401);
  const member = await join('member passcode!!');
  const [data, mac] = member.body.session.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, 'base64url').toString()), role: 'instructor' })).toString('base64url');
  assert.equal((await app(post('/api/class/end', {}, `${forged}.${mac}`))).status, 401);
});

test('members cannot control the class', async () => {
  const member = await join('member passcode!!');
  const { rest, calls } = fakeRest([]);
  for (const path of ['/api/class/mute-members', '/api/class/end', '/api/class/remove']) {
    assert.equal((await app(post(path, { identity: 'member-0123456789abcdef' }, member.body.session), rest)).status, 403);
  }
  assert.deepEqual(calls, []);
});

test('mute members mutes every microphone but the instructor', async () => {
  const lead = await join('instructor passcode');
  const { rest, calls } = fakeRest(['instructor', 'member-0000000000000001', 'member-0000000000000002']);
  const res = await app(post('/api/class/mute-members', {}, lead.body.session), rest);
  assert.deepEqual(await res.json(), { muted: 2 });
  assert.deepEqual(calls, [
    'mute fitness-morning-hiit member-0000000000000001 true microphone',
    'mute fitness-morning-hiit member-0000000000000002 true microphone',
  ]);
});

test('unmute, remove with a ban, and end the class', async () => {
  const lead = await join('instructor passcode');
  const { rest, calls } = fakeRest([]);
  const id = 'member-0123456789abcdef';
  assert.equal((await app(post('/api/class/unmute', { identity: id }, lead.body.session), rest)).status, 200);
  assert.equal((await app(post('/api/class/remove', { identity: id }, lead.body.session), rest)).status, 200);
  assert.equal((await app(post('/api/class/remove', { identity: 'instructor' }, lead.body.session), rest)).status, 400);
  assert.equal((await app(post('/api/class/end', {}, lead.body.session), rest)).status, 200);
  assert.deepEqual(calls, [
    `mute fitness-morning-hiit ${id} false microphone`,
    `remove fitness-morning-hiit ${id} ban=true`,
    'close fitness-morning-hiit',
  ]);
});

test('without a passcode of 12 characters the server says so', async () => {
  process.env.INSTRUCTOR_PASSCODE = 'short';
  const res = await join('short');
  assert.equal(res.status, 500);
  assert.match(res.body.error ?? '', /INSTRUCTOR_PASSCODE/);
});

test('GET /healthz answers ok', async () => {
  const res = await app(new Request('http://127.0.0.1:3001/healthz'));
  assert.equal(res.status, 200);
});
