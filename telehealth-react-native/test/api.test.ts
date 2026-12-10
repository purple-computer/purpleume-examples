import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ClinicServer, ServerError } from '../src/api.ts';

const VISIT = '0123456789abcdef01234567';
type Sent = { url: string; method: string; credentials: string; body?: string; signal?: AbortSignal };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new ClinicServer('http://127.0.0.1:3000', async (url, init) => {
    sent.push({ url, ...init });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

test('check-in sends only the name; every request carries the cookie and a time limit', async () => {
  const { server, sent } = fake([
    { status: 200, body: { status: 'waiting' } },
    { status: 200, body: { status: 'admitted' } },
    { status: 200, body: { token: 'jwt' } },
  ]);
  assert.equal(await server.checkIn(VISIT, 'Ana'), 'waiting');
  assert.equal(await server.status(VISIT), 'admitted');
  assert.equal(await server.token(VISIT), 'jwt');
  assert.deepEqual(
    sent.map((s) => [s.method, s.url.replace('http://127.0.0.1:3000', ''), s.credentials, s.body]),
    [
      ['POST', `/api/visits/${VISIT}/check-in`, 'include', '{"name":"Ana"}'],
      ['GET', `/api/visits/${VISIT}/status`, 'include', undefined],
      ['POST', `/api/visits/${VISIT}/token`, 'include', undefined],
    ],
  );
  assert.ok(sent.every((s) => s.signal instanceof AbortSignal));
});

test('no token before Admit, none after the end', async () => {
  await assert.rejects(fake([{ status: 403, body: { error: 'please wait: the clinician has not admitted you yet' } }]).server.token(VISIT), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    return true;
  });
  await assert.rejects(fake([{ status: 410, body: { error: 'this visit has ended' } }]).server.token(VISIT), /ended/);
});
