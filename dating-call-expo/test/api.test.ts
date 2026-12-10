import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DatingServer, ServerError, type CallView } from '../src/api.ts';
import { callError, endedMessage, justEnded, screenFor } from '../src/screens.ts';

type Call = { url: string; method: string; auth?: string; body?: unknown };

/** A fake server that answers each request with the next answer. */
function server(...answers: [number, unknown][]) {
  const calls: Call[] = [];
  const api = new DatingServer('http://127.0.0.1:3001', async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    const [status, body] = answers.shift() ?? [200, {}];
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  return { api, calls };
}

const wire = (c: Partial<Record<string, unknown>>) => ({ id: 'call-1', state: 'ringing', reason: null, direction: 'outgoing', peer: { id: 'sam', name: 'Sam' }, endedByMe: false, ...c });
const view = (c: Partial<CallView>): CallView => ({ id: 'call-1', state: 'ringing', reason: null, incoming: false, peer: { id: 'sam', name: 'Sam' }, endedByMe: false, ...c });

test('sign-in keeps the session and sends it as a bearer token afterwards', async () => {
  const { api, calls } = server([200, { session: 'sealed', user: { id: 'alex', name: 'Alex' }, matches: [{ id: 'sam', name: 'Sam' }] }], [200, { call: null }]);
  assert.equal(api.signedIn, false);
  const { me, matches } = await api.signIn('alex');
  assert.equal(me.name, 'Alex');
  assert.deepEqual(matches, [{ id: 'sam', name: 'Sam' }]);
  assert.equal(api.signedIn, true);
  assert.equal(await api.poll(), null);
  assert.deepEqual(calls[0], { url: 'http://127.0.0.1:3001/api/sign-in', method: 'POST', auth: undefined, body: { user: 'alex' } });
  assert.deepEqual(calls[1], { url: 'http://127.0.0.1:3001/api/call', method: 'GET', auth: 'Bearer sealed', body: undefined });
});

test('call, accept, end, token and report send only the ids', async () => {
  const { api, calls } = server(
    [200, { session: 's', user: { id: 'alex', name: 'Alex' }, matches: [] }],
    [200, { call: wire({}) }],
    [200, { call: wire({ state: 'active' }) }],
    [200, { token: 'tok' }],
    [204, null],
    [200, { call: wire({ state: 'ended', reason: 'hung_up', endedByMe: true }) }],
  );
  await api.signIn('alex');
  assert.equal((await api.call('sam'))?.state, 'ringing');
  assert.equal((await api.accept('call-1'))?.state, 'active');
  assert.equal(await api.token('call-1'), 'tok');
  await api.report('call-1');
  assert.equal((await api.end('call-1'))?.reason, 'hung_up');
  assert.deepEqual(
    calls.slice(1).map((c) => [c.url.replace('http://127.0.0.1:3001', ''), c.body]),
    [
      ['/api/call', { to: 'sam' }],
      ['/api/call/accept', { id: 'call-1' }],
      ['/api/token', { id: 'call-1' }],
      ['/api/report', { id: 'call-1' }],
      ['/api/call/end', { id: 'call-1' }],
    ],
  );
});

test('the call as seen from your side', async () => {
  const { api } = server([200, { call: wire({ direction: 'incoming' }) }]);
  assert.deepEqual(await api.poll(), view({ incoming: true }));
});

test('errors carry the server message; an unreachable server says where it looked', async () => {
  await assert.rejects(server([409, { error: 'busy' }]).api.call('sam'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 409);
    assert.equal(err.message, 'busy');
    return true;
  });
  const down = new DatingServer('http://127.0.0.1:3001', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(down.poll(), /Cannot reach the server at http:\/\/127\.0\.0\.1:3001/);
});

test('which screen a call means', () => {
  assert.equal(screenFor(null), 'matches');
  assert.equal(screenFor(view({ state: 'ended' })), 'matches');
  assert.equal(screenFor(view({ state: 'active' })), 'inCall');
  assert.equal(screenFor(view({ incoming: true })), 'incoming');
  assert.equal(screenFor(view({})), 'outgoing');
});

test('why a call ended, from each side', () => {
  assert.equal(endedMessage(view({ state: 'ended', reason: 'declined' })), 'Sam declined the call.');
  assert.equal(endedMessage(view({ state: 'ended', reason: 'declined', incoming: true })), null);
  assert.equal(endedMessage(view({ state: 'ended', reason: 'missed', incoming: true })), 'Missed call from Sam.');
  assert.equal(endedMessage(view({ state: 'ended', reason: 'hung_up', endedByMe: true })), null);
  assert.equal(endedMessage(view({ state: 'ended', reason: 'reported', endedByMe: true })), 'You reported Sam. They cannot call you again.');
  assert.equal(endedMessage(view({ state: 'ended', reason: 'moderation' })), 'The call ended: moderation flagged a video.');
});

test('call errors in words, and noticing the end of the call on screen', () => {
  assert.equal(callError('busy', 'Sam'), 'Sam is in another call, or you are.');
  assert.equal(callError('blocked', 'Sam'), 'You cannot call Sam.');
  assert.equal(justEnded(view({ state: 'active' }), view({ state: 'ended' })), true);
  assert.equal(justEnded(view({ state: 'ended' }), view({ state: 'ended' })), false);
  assert.equal(justEnded(view({ id: 'call-0', state: 'active' }), view({ state: 'ended' })), false);
});
