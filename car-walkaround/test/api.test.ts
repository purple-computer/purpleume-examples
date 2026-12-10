import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, WalkaroundServer } from '../src/api.ts';

function fakeServer(answers: Record<string, { status: number; body: unknown }>) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers[new URL(url).pathname] ?? { status: 404, body: { error: 'not found' } };
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  };
  return { calls, fetchFn };
}

const walk = { walkaround: 'sealed-walk.mac', vehicle: '2021 Mazda CX-5', link: 'http://127.0.0.1:3001/#sealed-walk.mac' };

test('signs in, then sends the session in a header for every call', async () => {
  const { calls, fetchFn } = fakeServer({
    '/api/sales/sign-in': { status: 200, body: { session: 's1' } },
    '/api/walkarounds': { status: 200, body: walk },
    '/api/token': { status: 200, body: { token: 't1' } },
  });
  const server = new WalkaroundServer('http://127.0.0.1:3001', fetchFn);
  assert.equal(server.signedIn, false);
  await server.signIn('Sam', 'sales passcode');
  assert.equal(server.signedIn, true);
  assert.deepEqual(calls[0].body, { name: 'Sam', passcode: 'sales passcode' });
  assert.equal(calls[0].headers.authorization, undefined);

  assert.deepEqual(await server.newWalkaround('2021 Mazda CX-5'), walk);
  assert.equal(calls[1].headers.authorization, 'Bearer s1');
  assert.equal(await server.token(walk), 't1');
  assert.deepEqual(calls[2].body, { walkaround: 'sealed-walk.mac' });
  for (const c of calls) assert.doesNotMatch(c.url, /passcode|s1|sealed-walk/);
});

test("an error carries the server's message and status", async () => {
  const { fetchFn } = fakeServer({ '/api/sales/sign-in': { status: 403, body: { error: 'wrong passcode' } } });
  const server = new WalkaroundServer('http://127.0.0.1:3001', fetchFn);
  await assert.rejects(server.signIn('Sam', 'nope'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    assert.equal(err.message, 'wrong passcode');
    return true;
  });
  assert.equal(server.signedIn, false);
});

test('an answer without JSON still gives a message', async () => {
  const fetchFn = async () => ({ ok: false, status: 502, json: async () => Promise.reject(new Error('not JSON')) });
  await assert.rejects(new WalkaroundServer('http://x', fetchFn).end(walk), /answered 502/);
});
