import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DatingServer, ServerError, type CallView } from '../src/api.ts';

type Sent = { url: string; method: string; headers: Record<string, string>; body?: string };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new DatingServer('http://127.0.0.1:3001', async (url, init) => {
    sent.push({ url, ...init });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

const call: CallView = {
  id: 'call-1',
  state: 'ringing',
  reason: null,
  direction: 'incoming',
  peer: { id: 'alex', name: 'Alex' },
  endedByMe: false,
};

test('sign-in keeps the session and sends it as a bearer token afterwards', async () => {
  const { server, sent } = fake([
    { status: 200, body: { session: 'sealed', user: { id: 'sam', name: 'Sam' }, matches: [{ id: 'alex', name: 'Alex' }] } },
    { status: 200, body: { call } },
  ]);
  const { me, matches } = await server.signIn('sam');
  assert.equal(me.name, 'Sam');
  assert.deepEqual(matches, [{ id: 'alex', name: 'Alex' }]);
  assert.equal(sent[0].headers.authorization, undefined);
  assert.equal(sent[0].body, JSON.stringify({ user: 'sam' }));

  assert.deepEqual(await server.poll(), call);
  assert.equal(sent[1].method, 'GET');
  assert.equal(sent[1].url, 'http://127.0.0.1:3001/api/call');
  assert.equal(sent[1].headers.authorization, 'Bearer sealed');
});

test('the app sends only the call id: accept, end, token and report', async () => {
  const { server, sent } = fake([
    { status: 200, body: { session: 's', user: { id: 'sam', name: 'Sam' }, matches: [] } },
    { status: 200, body: { call: { ...call, state: 'active' } } },
    { status: 200, body: { token: 'jwt' } },
    { status: 204, body: null },
    { status: 200, body: { call: { ...call, state: 'ended', reason: 'hung_up', endedByMe: true } } },
  ]);
  await server.signIn('sam');
  assert.equal((await server.accept('call-1'))?.state, 'active');
  assert.equal(await server.token('call-1'), 'jwt');
  await server.report('call-1');
  assert.equal((await server.end('call-1'))?.reason, 'hung_up');
  assert.deepEqual(
    sent.slice(1).map((s) => [s.url.replace('http://127.0.0.1:3001', ''), s.body]),
    [
      ['/api/call/accept', '{"id":"call-1"}'],
      ['/api/token', '{"id":"call-1"}'],
      ['/api/report', '{"id":"call-1"}'],
      ['/api/call/end', '{"id":"call-1"}'],
    ],
  );
});

test('no call is null', async () => {
  const { server } = fake([{ status: 200, body: { call: null } }]);
  assert.equal(await server.poll(), null);
});

test('an error carries what the server said and its status', async () => {
  const { server } = fake([{ status: 409, body: { error: 'busy' } }]);
  await assert.rejects(server.call('alex'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.message, 'busy');
    assert.equal(err.status, 409);
    return true;
  });
});

test('a token answer without a token is an error', async () => {
  const { server } = fake([{ status: 200, body: {} }]);
  await assert.rejects(server.token('call-1'), /no token/);
});

test('an unreachable server says where it tried', async () => {
  const server = new DatingServer('http://127.0.0.1:3001', async () => {
    throw new Error('Network request failed');
  });
  await assert.rejects(server.poll(), /Cannot reach the server at http:\/\/127\.0\.0\.1:3001/);
});
