import assert from 'node:assert/strict';
import { test } from 'node:test';

import { app, type Rest } from '../lib/app.js';

// A well-formed secret for the tests, not a real key. No Upstash variables:
// the classes are in memory.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEACHER_PASSCODE = 'teacher pass';

const done: string[] = [];
const rest = {
  participants: {
    async mute(room: string, identity: string, req: { muted: boolean; sources?: readonly string[] }) {
      done.push(`mute ${room} ${identity} ${req.muted} ${req.sources?.join(',')}`);
    },
  },
  rooms: {
    async close(room: string) {
      done.push(`close ${room}`);
    },
  },
} as unknown as Rest;

async function call(method: string, path: string, session?: string, payload?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  const res = await app(new Request(`http://127.0.0.1:3001${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(payload ?? {}) }), rest);
  return { status: res.status, body: res.status === 204 ? {} : ((await res.json()) as Record<string, any>) };
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('a class from start to end: join, raise a hand, allowed to speak, stopped', async () => {
  const teacher = await call('POST', '/api/teacher', undefined, { passcode: 'teacher pass' });
  assert.equal(teacher.status, 200);
  const code = teacher.body.code as string;
  const t = teacher.body.session as string;
  const tc = claims((await call('POST', '/api/token', t)).body.token);
  assert.equal(tc.sub, 'teacher');
  assert.equal(tc.grants.publish, true);

  const student = await call('POST', '/api/join', undefined, { code: code.toLowerCase(), name: '  Ann  ' });
  const sid = student.body.session as string;
  const identity = student.body.identity as string;
  const watch = claims((await call('POST', '/api/token', sid)).body.token);
  assert.equal(watch.room, tc.room);
  assert.equal(watch.sub, identity);
  assert.equal(watch.name, 'Ann');
  assert.equal(watch.grants.publish, false);

  assert.equal((await call('POST', '/api/hand', sid, { raised: true })).status, 204);
  assert.deepEqual((await call('GET', '/api/hands', t)).body.hands, [identity]);
  assert.equal((await call('GET', '/api/hands', sid)).status, 403, 'students do not see the hands');

  assert.equal((await call('POST', '/api/speak', t, { identity, allowed: true })).status, 200);
  assert.deepEqual((await call('GET', '/api/me', sid)).body, { role: 'student', code, allowed: true, raised: false });
  assert.equal(claims((await call('POST', '/api/token', sid)).body.token).grants.publish, true);

  assert.equal((await call('POST', '/api/speak', t, { identity, allowed: false })).status, 200);
  assert.equal(claims((await call('POST', '/api/token', sid)).body.token).grants.publish, false);
  assert.deepEqual(done.splice(0), [
    `mute ${tc.room} ${identity} false camera,microphone`,
    `mute ${tc.room} ${identity} true camera,microphone`,
  ]);

  assert.equal((await call('POST', '/api/end', t)).status, 204);
  assert.deepEqual(done.splice(0), [`close ${tc.room}`]);
  assert.equal((await call('POST', '/api/token', sid)).status, 410);
  assert.deepEqual((await call('GET', '/api/me', sid)).body, { role: null, ended: true });
});

test('students cannot let anyone speak or end the class', async () => {
  const teacher = await call('POST', '/api/teacher', undefined, { passcode: 'teacher pass' });
  const student = await call('POST', '/api/join', undefined, { code: teacher.body.code, name: 'Bo' });
  const sid = student.body.session as string;
  assert.equal((await call('POST', '/api/speak', sid, { identity: student.body.identity, allowed: true })).status, 403);
  assert.equal((await call('POST', '/api/end', sid)).status, 403);
  assert.deepEqual(done, []);
});

test('a wrong passcode, a wrong code, no name or no session is refused', async () => {
  assert.equal((await call('POST', '/api/teacher', undefined, { passcode: 'nope' })).status, 401);
  assert.equal((await call('POST', '/api/join', undefined, { code: 'ZZZZZZ', name: 'Ann' })).status, 404);
  const teacher = await call('POST', '/api/teacher', undefined, { passcode: 'teacher pass' });
  assert.equal((await call('POST', '/api/join', undefined, { code: teacher.body.code, name: ' ' })).status, 400);
  assert.equal((await call('POST', '/api/token')).status, 401);
  assert.equal((await call('POST', '/api/token', '00000000-0000-0000-0000-000000000000')).status, 401);
});

test('GET /healthz answers ok', async () => {
  assert.equal((await app(new Request('http://127.0.0.1:3001/healthz'))).status, 200);
});
