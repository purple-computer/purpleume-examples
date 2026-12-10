import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, StageServer } from '../src/api.ts';

type Sent = { url: string; credentials: string; body?: string };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new StageServer('http://127.0.0.1:3000', async (url, init) => {
    sent.push({ url, credentials: init.credentials, body: init.body });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

test('join sends only a name and returns the place and the token; every request carries the cookie', async () => {
  const { server, sent } = fake([
    { status: 200, body: { state: 'audience', token: 'view' } },
    { status: 200, body: { state: 'raised' } },
    { status: 200, body: { state: 'stage' } },
    { status: 200, body: { state: 'stage', token: 'stage' } },
    { status: 204, body: null },
  ]);
  assert.deepEqual(await server.join('Mia'), { place: 'audience', token: 'view' });
  assert.equal(await server.hand(true), 'raised');
  assert.equal(await server.me(), 'stage');
  assert.deepEqual(await server.token(), { place: 'stage', token: 'stage' });
  await server.leaveStage();
  assert.deepEqual(
    sent.map((s) => [s.url.replace('http://127.0.0.1:3000', ''), s.credentials, s.body]),
    [
      ['/api/join', 'include', '{"name":"Mia"}'],
      ['/api/hand', 'include', '{"raised":true}'],
      ['/api/me', 'include', '{}'],
      ['/api/token', 'include', '{}'],
      ['/api/leave-stage', 'include', '{}'],
    ],
  );
});

test('an unknown place is the audience', async () => {
  assert.equal(await fake([{ status: 200, body: { state: 'backstage' } }]).server.me(), 'audience');
});

test('errors say what the server said', async () => {
  await assert.rejects(fake([{ status: 404, body: { error: 'join first' } }]).server.me(), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 404);
    assert.equal(err.message, 'join first');
    return true;
  });
  await assert.rejects(fake([{ status: 200, body: { state: 'audience' } }]).server.join('Mia'), /no token/);
  await assert.rejects(fake([{ status: 429, body: { error: 'too many requests, slow down' } }]).server.hand(true), /slow down/);
});
