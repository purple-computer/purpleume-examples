import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TokenClient, TokenServerError, type Fetch } from '../src/tokenClient.ts';

type Sent = { url: string; headers: Record<string, string>; body: unknown };

/** A token server that answers from a list, and records what it was sent. */
function server(...answers: { status: number; body?: unknown; text?: string }[]) {
  const sent: Sent[] = [];
  const fetchFn: Fetch = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers.shift() ?? { status: 500 };
    return { ok: a.status < 300, status: a.status, text: async () => a.text ?? JSON.stringify(a.body ?? {}) };
  };
  return { sent, client: new TokenClient('http://10.0.2.2:3001', 'correct horse battery', 'demo', 'Ada', fetchFn) };
}

test('the passcode goes in the header, the room and name in the body', async () => {
  const { sent, client } = server({ status: 200, body: { token: 't1', seat: 's1', host: false } });
  assert.equal(await client.fetchToken(), 't1');
  assert.equal(sent[0].url, 'http://10.0.2.2:3001/api/token');
  assert.equal(sent[0].headers.authorization, 'Bearer correct horse battery');
  assert.deepEqual(sent[0].body, { room: 'demo', name: 'Ada' });
  assert.equal(client.host, false);
});

test('a fresh token sends the seat back, and the host flag is kept', async () => {
  const { sent, client } = server(
    { status: 200, body: { token: 't1', seat: 's1', host: true } },
    { status: 200, body: { token: 't2', seat: 's1', host: true } },
  );
  await client.fetchToken();
  assert.equal(await client.fetchToken(), 't2');
  assert.deepEqual(sent[1].body, { room: 'demo', name: 'Ada', seat: 's1' });
  assert.equal(client.host, true);
});

test("the server's words come back as the error", async () => {
  const { client } = server({ status: 401, body: { error: 'wrong passcode' } });
  await assert.rejects(client.fetchToken(), (err: unknown) => err instanceof TokenServerError && err.message === 'Token server: wrong passcode');
  const bad = server({ status: 502, text: '<html>' });
  await assert.rejects(bad.client.fetchToken(), /HTTP 502/);
  const odd = server({ status: 200, body: { token: 1 } });
  await assert.rejects(odd.client.fetchToken(), /unexpected answer/);
});

test('no server: a sentence with the address', async () => {
  const client = new TokenClient('http://10.0.2.2:3001', 'x', 'demo', 'Ada', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(client.fetchToken(), /Cannot reach the token server at http:\/\/10\.0\.2\.2:3001/);
});

test('a host mutes one source of one participant', async () => {
  const { sent, client } = server({ status: 204, text: '' }, { status: 403, body: { error: 'only a host can mute people' } });
  await client.mute('user-0123456789abcdef', 'camera', true);
  assert.equal(sent[0].url, 'http://10.0.2.2:3001/api/mute');
  assert.deepEqual(sent[0].body, { room: 'demo', identity: 'user-0123456789abcdef', source: 'camera', muted: true });
  await assert.rejects(client.mute('user-0123456789abcdef', 'camera', false), /only a host can mute people/);
});
