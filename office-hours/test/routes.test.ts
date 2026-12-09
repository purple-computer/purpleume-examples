import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { request } from './helpers';
import { MemoryStore } from '../lib/memory-store';
import { setRest, type Rest } from '../lib/purpleume';
import { setStore } from '../lib/store';
import { POST as getInLine } from '../app/api/queue/route';
import { GET as me } from '../app/api/queue/me/route';
import { POST as studentToken } from '../app/api/queue/me/token/route';
import { POST as signIn } from '../app/api/teacher/sign-in/route';
import { POST as next } from '../app/api/teacher/next/route';
import { POST as end } from '../app/api/teacher/end/route';
import { POST as teacherToken } from '../app/api/teacher/token/route';

process.env.TEACHER_PASSCODE = 'teacher passcode for tests';

let closed: string[] = [];
beforeEach(() => {
  setStore(new MemoryStore());
  closed = [];
  setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as unknown as Rest);
});

const as = (path: string, cookie: string, method = 'POST') => new Request(`http://localhost${path}`, { method, headers: { cookie } });

async function student(name: string): Promise<string> {
  const res = await getInLine(request('/api/queue', null, { name, question: `${name} is stuck on recursion` }));
  assert.equal(res.status, 201);
  return res.headers.get('set-cookie')!.split(';')[0];
}
async function teacher(): Promise<string> {
  const res = await signIn(request('/api/teacher/sign-in', null, { passcode: 'teacher passcode for tests' }));
  assert.equal(res.status, 204);
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('a waiting student gets no token; once called, a token for the conversation room', async () => {
  const ana = await student('Ana');
  const bo = await student('Bo');
  assert.deepEqual(await (await me(as('/api/queue/me', bo, 'GET'))).json(), { status: 'waiting', name: 'Bo', question: 'Bo is stuck on recursion', position: 2 });
  assert.equal((await studentToken(as('/api/queue/me/token', ana))).status, 409);

  const t = await teacher();
  const { called } = await (await next(as('/api/teacher/next', t))).json();
  assert.equal(called.name, 'Ana');
  assert.match(called.room, /^oh-[0-9a-f-]{36}$/);
  assert.equal((await (await me(as('/api/queue/me', ana, 'GET'))).json()).status, 'called');
  assert.equal((await (await me(as('/api/queue/me', bo, 'GET'))).json()).position, 1);

  const s = decodeToken((await (await studentToken(as('/api/queue/me/token', ana))).json()).token).claims;
  assert.equal(s.room, called.room);
  assert.match(s.sub, /^student-[0-9a-f-]{36}$/);
  assert.equal(s.name, 'Ana');
  assert.deepEqual(s.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
  // Bo is still waiting.
  assert.equal((await studentToken(as('/api/queue/me/token', bo))).status, 409);

  const tt = await (await teacherToken(as('/api/teacher/token', t))).json();
  assert.equal(decodeToken(tt.token).claims.room, called.room);
  assert.equal(decodeToken(tt.token).claims.sub, 'teacher');
});

test('Next ends the conversation: the room is closed and the student gets no new token', async () => {
  const ana = await student('Ana');
  await student('Bo');
  const t = await teacher();
  const first = (await (await next(as('/api/teacher/next', t))).json()).called;
  const second = (await (await next(as('/api/teacher/next', t))).json()).called;
  assert.equal(second.name, 'Bo');
  assert.deepEqual(closed, [first.room]);
  assert.equal((await (await me(as('/api/queue/me', ana, 'GET'))).json()).status, 'done');
  assert.equal((await studentToken(as('/api/queue/me/token', ana))).status, 410);

  // End with a room that already ended by itself (both left): not_found is fine.
  setRest({ rooms: { close: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.deepEqual(await (await end(as('/api/teacher/end', t))).json(), { ended: 'Bo' });
  assert.equal((await teacherToken(as('/api/teacher/token', t))).status, 409);
});

test('teacher routes need the teacher cookie; a student cookie or the wrong passcode does not do', async () => {
  const ana = await student('Ana');
  for (const route of [next, end, teacherToken]) assert.equal((await route(as('/x', ana))).status, 403);
  assert.equal((await next(request('/x', null))).status, 403);
  assert.equal((await signIn(request('/api/teacher/sign-in', null, { passcode: 'nope' }))).status, 403);
  assert.equal((await studentToken(request('/x', null))).status, 401);
  // A forged cookie that claims to be the teacher.
  const forged = `office-hours=${Buffer.from(JSON.stringify({ role: 'teacher', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await next(as('/x', forged))).status, 403);
});

test('a name and a question are required, and one place in line per browser', async () => {
  assert.equal((await getInLine(request('/api/queue', null, { name: 'Ana', question: ' ' }))).status, 400);
  const ana = await student('Ana');
  const again = new Request('http://localhost/api/queue', { method: 'POST', headers: { cookie: ana, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ana', question: 'again' }) });
  assert.equal((await getInLine(again)).status, 409);
});
