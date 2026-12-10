import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ClassServer, ServerError } from '../src/api.ts';

type Sent = { url: string; method: string; credentials: string; body?: string };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new ClassServer('http://127.0.0.1:3000', async (url, init) => {
    sent.push({ url, method: init.method, credentials: init.credentials, body: init.body });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

test('every request carries the cookie; join sends only the code and the name', async () => {
  const { server, sent } = fake([
    { status: 200, body: { code: 'K7MQ2D' } },
    { status: 200, body: { token: 'jwt' } },
    { status: 204, body: null },
  ]);
  await server.join('K7MQ2D', 'Mia');
  assert.equal(await server.token(), 'jwt');
  await server.leave();
  assert.deepEqual(
    sent.map((s) => [s.url, s.method, s.credentials, s.body]),
    [
      ['http://127.0.0.1:3000/api/join', 'POST', 'include', '{"code":"K7MQ2D","name":"Mia"}'],
      ['http://127.0.0.1:3000/api/token', 'POST', 'include', undefined],
      ['http://127.0.0.1:3000/api/leave', 'POST', 'include', undefined],
    ],
  );
});

test('me: a student, nobody, or an ended class', async () => {
  assert.deepEqual(await fake([{ status: 200, body: { role: 'student', code: 'K7MQ2D', name: 'Mia', allowed: true } }]).server.me(), {
    role: 'student',
    code: 'K7MQ2D',
    name: 'Mia',
    allowed: true,
  });
  assert.deepEqual(await fake([{ status: 200, body: { role: null, ended: true } }]).server.me(), { role: null, ended: true });
});

test('errors say what the server said', async () => {
  await assert.rejects(fake([{ status: 404, body: { error: 'no class with this code' } }]).server.join('AAAAAA', 'Mia'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 404);
    assert.equal(err.message, 'no class with this code');
    return true;
  });
  await assert.rejects(fake([{ status: 410, body: { error: 'the class has ended' } }]).server.token(), /has ended/);
  await assert.rejects(fake([{ status: 200, body: {} }]).server.token(), /no token/);
});
