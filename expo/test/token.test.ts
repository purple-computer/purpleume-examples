import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fetchToken, ROOM_NAME, TokenError, type Session } from '../src/token.ts';

function fakeServer(status: number, body: unknown) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: status === 200, status, json: async () => body };
  };
  return { calls, fetchFn };
}

const session = (): Session => ({ server: 'http://127.0.0.1:3001', passcode: 'correct horse battery', room: 'expo', name: 'Ada' });

test('sends the passcode in a header and the room and name in the body', async () => {
  const { calls, fetchFn } = fakeServer(200, { token: 't1', identity: 'user-0123456789abcdef' });
  const s = session();
  assert.equal(await fetchToken(s, fetchFn), 't1');
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/token');
  assert.equal(calls[0].headers.authorization, 'Bearer correct horse battery');
  assert.deepEqual(calls[0].body, { room: 'expo', name: 'Ada' });
  assert.doesNotMatch(calls[0].url, /correct/);
});

test('remembers the identity and sends it back for a fresh token', async () => {
  const { calls, fetchFn } = fakeServer(200, { token: 't', identity: 'user-0123456789abcdef' });
  const s = session();
  await fetchToken(s, fetchFn);
  await fetchToken(s, fetchFn);
  assert.equal(s.identity, 'user-0123456789abcdef');
  assert.deepEqual(calls[1].body, { room: 'expo', name: 'Ada', identity: 'user-0123456789abcdef' });
});

test('an error carries the server message and status', async () => {
  const { fetchFn } = fakeServer(401, { error: 'wrong passcode' });
  await assert.rejects(fetchToken(session(), fetchFn), (err: unknown) => {
    assert.ok(err instanceof TokenError);
    assert.equal(err.status, 401);
    assert.equal(err.message, 'wrong passcode');
    return true;
  });
});

test('room names the token server accepts', () => {
  assert.ok(ROOM_NAME.test('expo'));
  assert.ok(ROOM_NAME.test('team_standup-2'));
  assert.ok(!ROOM_NAME.test(''));
  assert.ok(!ROOM_NAME.test('a b'));
  assert.ok(!ROOM_NAME.test('x'.repeat(65)));
});
