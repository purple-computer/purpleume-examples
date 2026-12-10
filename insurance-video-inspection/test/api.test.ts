import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InspectionServer, ServerError } from '../src/api.ts';

function fakeServer(answers: Record<string, { status: number; body: unknown }>) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers[new URL(url).pathname] ?? { status: 404, body: { error: 'not found' } };
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  };
  return { calls, fetchFn };
}

test('joins with the code, then asks for tokens with the session in a header', async () => {
  const { calls, fetchFn } = fakeServer({
    '/api/inspections/join': { status: 200, body: { session: 's1', claim: 'CLM-1' } },
    '/api/token': { status: 200, body: { token: 't1' } },
  });
  const server = new InspectionServer('http://127.0.0.1:3001', fetchFn);
  assert.equal(await server.join('code.mac'), 'CLM-1');
  assert.deepEqual(calls[0].body, { inspection: 'code.mac' });
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(await server.token(), 't1');
  assert.equal(calls[1].headers.authorization, 'Bearer s1');
  for (const c of calls) assert.doesNotMatch(c.url, /code|s1/);
});

test("an expired code: the server's message, and no session kept", async () => {
  const { calls, fetchFn } = fakeServer({
    '/api/inspections/join': { status: 404, body: { error: 'this inspection code is not valid any more' } },
  });
  const server = new InspectionServer('http://127.0.0.1:3001', fetchFn);
  await assert.rejects(server.join('old.mac'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 404);
    assert.match(err.message, /not valid/);
    return true;
  });
  await assert.rejects(server.token());
  assert.equal(calls[1].headers.authorization, undefined);
});
