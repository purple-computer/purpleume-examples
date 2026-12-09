import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { params, request, teacherCookie } from './helpers';
import { isPhoneCode, isStudentKey, PHONE_SECONDS, phoneCode, studentKey } from '../lib/lessons';
import { isTeacherValue } from '../lib/session';
import { POST as signIn } from '../app/api/session/route';
import { POST as openLesson } from '../app/api/lessons/route';
import { POST as phone } from '../app/api/lessons/[id]/phone/route';
import { POST as token } from '../app/api/lessons/[id]/token/route';

const ID = '0123456789';

test('sign-in needs the passcode and sets a signed cookie', async () => {
  assert.equal((await signIn(request('/api/session', null, { passcode: 'nope' }))).status, 403);
  const res = await signIn(request('/api/session', null, { passcode: 'teacher passcode for tests' }));
  assert.equal(res.status, 200);
  const value = /music-lessons-teacher=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
  assert.ok(isTeacherValue(value));
  assert.ok(!isTeacherValue(value.replace(/.$/, value.endsWith('x') ? 'y' : 'x')));
});

test('only the teacher opens a lesson; the student link carries the key after #', async () => {
  assert.equal((await openLesson(request('/api/lessons', null))).status, 401);
  const body = await (await openLesson(request('/api/lessons', teacherCookie()))).json();
  assert.match(body.id, /^[0-9a-f]{10}$/);
  const key = /#k=(.+)$/.exec(body.studentLink)![1];
  assert.ok(isStudentKey(body.id, key));
  assert.ok(!isStudentKey('ffffffffff', key));
});

test('each role gets its own identity and grants; the phone may send its camera only', async () => {
  const claims = async (req: Request) => decodeToken((await (await token(req, params(ID))).json()).token).claims;
  const t = await claims(request('/x', teacherCookie(), { role: 'teacher' }));
  assert.equal(t.room, `lesson-${ID}`);
  assert.equal(t.sub, 'teacher');
  const s = await claims(request('/x', null, { role: 'student', key: studentKey(ID) }));
  assert.equal(s.sub, 'student');
  assert.deepEqual(s.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  const h = await claims(request('/x', null, { role: 'hands', code: phoneCode(ID) }));
  assert.equal(h.sub, 'teacher-hands');
  assert.deepEqual(h.grants, { publish: true, subscribe: false, sources: ['camera'], message: false });
});

test('no token without the right proof', async () => {
  const status = async (req: Request, id = ID) => (await token(req, params(id))).status;
  assert.equal(await status(request('/x', null, { role: 'teacher' })), 401);
  assert.equal(await status(request('/x', null, { role: 'student' })), 403);
  assert.equal(await status(request('/x', null, { role: 'student', key: studentKey('ffffffffff') })), 403);
  assert.equal(await status(request('/x', null, { role: 'hands', code: studentKey(ID) })), 403);
  assert.equal(await status(request('/x', null, { role: 'student', key: studentKey(ID) }), '../etc'), 404);
  assert.equal(await status(request('/x', null, { role: 'admin' })), 400);
});

test('the phone code is made by the teacher only and stops working after the lesson', async () => {
  assert.equal((await phone(request('/x', null), params(ID))).status, 401);
  const { phoneLink } = await (await phone(request('/x', teacherCookie()), params(ID))).json();
  const code = /#c=(.+)$/.exec(phoneLink)![1];
  assert.ok(phoneLink.startsWith(`/lesson/${ID}/hands#c=`));
  assert.ok(isPhoneCode(ID, code));
  const now = Date.now();
  const old = phoneCode(ID, now - (PHONE_SECONDS + 5) * 1000);
  assert.ok(!isPhoneCode(ID, old, now));
  assert.ok(!isPhoneCode('ffffffffff', code));
});
