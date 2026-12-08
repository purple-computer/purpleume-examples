import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RandomChatServer, ServerError } from '../src/api.ts';
import { afterDisconnect, peerLeftNote, SPENDING_LIMIT_NOTE } from '../src/words.ts';

type Call = { url: string; method: string; credentials: string };

function server(status: number, body: unknown) {
  const calls: Call[] = [];
  const api = new RandomChatServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  return { api, calls };
}

test('every request is a POST that carries the cookie', async () => {
  const { api, calls } = server(200, { status: 'waiting' });
  await api.match();
  await api.leave();
  await api.report();
  assert.deepEqual(
    calls.map((c) => [c.url, c.method, c.credentials]),
    [
      ['http://127.0.0.1:3000/api/match', 'POST', 'include'],
      ['http://127.0.0.1:3000/api/leave', 'POST', 'include'],
      ['http://127.0.0.1:3000/api/report', 'POST', 'include'],
    ],
  );
});

test('match: waiting, matched with a token, banned, slow', async () => {
  assert.deepEqual(await server(200, { status: 'waiting' }).api.match(), { status: 'waiting' });
  assert.deepEqual(await server(200, { status: 'matched', token: 'tok' }).api.match(), { status: 'matched', token: 'tok' });
  assert.deepEqual(await server(403, { status: 'banned' }).api.match(), { status: 'banned' });
  assert.deepEqual(await server(429, { error: 'too many requests, slow down' }).api.match(), { status: 'slow' });
});

test('match: a matched answer without a token is not a match', async () => {
  assert.deepEqual(await server(200, { status: 'matched' }).api.match(), { status: 'waiting' });
});

test('match: a server error says what the server said', async () => {
  await assert.rejects(server(500, { error: 'Set PURPLEUME_API_SECRET (see .env.example).' }).api.match(), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 500);
    assert.match(err.message, /PURPLEUME_API_SECRET/);
    return true;
  });
});

test('token: returns the token, or throws when there is no match', async () => {
  assert.equal(await server(200, { token: 'fresh' }).api.token(), 'fresh');
  await assert.rejects(server(404, { error: 'no match' }).api.token(), /no match/);
});

test('report: true only when the server took it', async () => {
  assert.equal(await server(204, null).api.report(), true);
  assert.equal(await server(404, { error: 'no match' }).api.report(), false);
});

test('words: why the other person left', () => {
  assert.equal(peerLeftNote('left'), 'The other person left.');
  assert.equal(peerLeftNote('banned'), 'The other person was removed.');
  assert.equal(peerLeftNote('moderation'), 'The other person was removed.');
  assert.equal(peerLeftNote(undefined), 'The other person left.');
});

test('words: removed or out of budget stops, anything else searches again', () => {
  assert.deepEqual(afterDisconnect('kicked', 'banned'), { stop: true, note: 'You were removed from the call (banned).' });
  assert.deepEqual(afterDisconnect('forbidden', 'spending_limit'), { stop: true, note: SPENDING_LIMIT_NOTE });
  assert.equal(afterDisconnect('reconnect_failed', undefined).stop, false);
});
