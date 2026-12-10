import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TOKEN_SERVER, TokenClient, TokenError } from '../src/token.ts';

type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function client(answers: { status: number; body: unknown }[]) {
  const sent: Sent[] = [];
  const c = new TokenClient('http://127.0.0.1:3001', 'correct horse battery', 'demo-room', 'Ada', async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers.shift()!;
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { c, sent };
}

test('the token server on this computer, through adb reverse on Android', () => {
  assert.equal(TOKEN_SERVER, 'http://127.0.0.1:3001');
});

test('the passcode goes in a header, the room and the name in the body', async () => {
  const { c, sent } = client([{ status: 200, body: { token: 'tok-1', seat: 'seat-1' } }]);
  assert.equal(await c.fetch(), 'tok-1');
  assert.equal(sent[0].url, 'http://127.0.0.1:3001/api/token');
  assert.equal(sent[0].headers.authorization, 'Bearer correct horse battery');
  assert.deepEqual(sent[0].body, { room: 'demo-room', name: 'Ada' });
});

test('a fresh token for a reconnect sends the seat back', async () => {
  const { c, sent } = client([
    { status: 200, body: { token: 'tok-1', seat: 'seat-1' } },
    { status: 200, body: { token: 'tok-2', seat: 'seat-1' } },
  ]);
  await c.fetch();
  // The SDK calls it without `this`: getToken is passed as a plain function.
  const getToken = c.fetch;
  assert.equal(await getToken(), 'tok-2');
  assert.equal(sent[1].body.seat, 'seat-1');
});

test('the server error is the message', async () => {
  const { c } = client([{ status: 401, body: { error: 'wrong passcode' } }]);
  await assert.rejects(c.fetch(), (err: unknown) => err instanceof TokenError && err.message === 'wrong passcode');
});

test('an answer without a token or without JSON is an error', async () => {
  await assert.rejects(client([{ status: 200, body: {} }]).c.fetch(), /HTTP 200/);
  await assert.rejects(client([{ status: 502, body: null }]).c.fetch(), /HTTP 502/);
});

test('a network error says which address it tried', async () => {
  const c = new TokenClient('http://127.0.0.1:3001', 'p', 'r', 'n', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(c.fetch(), /Could not reach the token server at http:\/\/127\.0\.0\.1:3001/);
});
