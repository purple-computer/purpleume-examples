import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { cookieFrom, instructorCookie, params, request } from './helpers';
import { COUNTER_SECONDS, counterCode, isCounterCode, isStudentKey, studentKey } from '../lib/classes';
import { isInstructorValue } from '../lib/session';
import { POST as signIn } from '../app/api/session/route';
import { POST as openClass } from '../app/api/classes/route';
import { POST as counter } from '../app/api/classes/[id]/counter/route';
import { POST as join } from '../app/api/classes/[id]/join/route';
import { POST as token } from '../app/api/classes/[id]/token/route';

const ID = '0123456789';

test('sign-in needs the passcode and sets a signed cookie', async () => {
  assert.equal((await signIn(request('/api/session', null, { passcode: 'nope' }))).status, 403);
  const res = await signIn(request('/api/session', null, { passcode: 'instructor passcode for tests' }));
  assert.equal(res.status, 200);
  const value = cookieFrom(res).split('=')[1];
  assert.ok(isInstructorValue(value));
  assert.ok(!isInstructorValue(value.replace(/.$/, value.endsWith('x') ? 'y' : 'x')));
});

test('only the instructor opens a class; the students link carries the key after #', async () => {
  assert.equal((await openClass(request('/api/classes', null))).status, 401);
  const body = await (await openClass(request('/api/classes', instructorCookie()))).json();
  assert.match(body.id, /^[0-9a-f]{10}$/);
  const key = /#k=(.+)$/.exec(body.studentLink)![1];
  assert.ok(isStudentKey(body.id, key));
  assert.ok(!isStudentKey('ffffffffff', key));
});

test('the instructor and the counter device get their own identity and grants', async () => {
  const claims = async (req: Request) => decodeToken((await (await token(req, params(ID))).json()).token).claims;
  const i = await claims(request('/x', instructorCookie(), { role: 'instructor' }));
  assert.equal(i.room, `class-${ID}`);
  assert.equal(i.sub, 'instructor');
  assert.deepEqual(i.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  const c = await claims(request('/x', null, { role: 'counter', code: counterCode(ID) }));
  assert.equal(c.sub, 'instructor-counter');
  assert.deepEqual(c.grants, { publish: true, subscribe: false, sources: ['camera'], message: false });
  assert.equal(c.maxResolution, '720p');
});

test('a student enters a name with the key, then gets a watch-only token with messages', async () => {
  assert.equal((await join(request('/x', null, { key: studentKey('ffffffffff'), name: 'Mia' }), params(ID))).status, 403);
  assert.equal((await join(request('/x', null, { key: studentKey(ID), name: '  ' }), params(ID))).status, 400);
  const res = await join(request('/x', null, { key: studentKey(ID), name: 'Mia' }), params(ID));
  assert.equal(res.status, 200);
  const cookie = cookieFrom(res);
  const t = decodeToken((await (await token(request('/x', cookie, { role: 'student' }), params(ID))).json()).token).claims;
  assert.match(t.sub, /^student-[0-9a-f]{8}$/);
  assert.equal(t.name, 'Mia');
  assert.deepEqual(t.grants, { publish: false, subscribe: true, message: true });
  // The same cookie gives the same identity on a reconnect.
  const again = decodeToken((await (await token(request('/x', cookie, { role: 'student' }), params(ID))).json()).token).claims;
  assert.equal(again.sub, t.sub);
  // The cookie of one class does not open another.
  assert.equal((await token(request('/x', cookie, { role: 'student' }), params('ffffffffff'))).status, 403);
});

test('no token without the right proof', async () => {
  const status = async (req: Request, id = ID) => (await token(req, params(id))).status;
  assert.equal(await status(request('/x', null, { role: 'instructor' })), 401);
  assert.equal(await status(request('/x', null, { role: 'student' })), 403);
  assert.equal(await status(request('/x', 'cooking-class-student=forged.value', { role: 'student' })), 403);
  assert.equal(await status(request('/x', null, { role: 'counter', code: studentKey(ID) })), 403);
  assert.equal(await status(request('/x', instructorCookie(), { role: 'instructor' }), '../etc'), 404);
  assert.equal(await status(request('/x', null, { role: 'admin' })), 400);
});

test('the counter code is made by the instructor only and stops working after the class', async () => {
  assert.equal((await counter(request('/x', null), params(ID))).status, 401);
  const { counterLink } = await (await counter(request('/x', instructorCookie()), params(ID))).json();
  assert.ok(counterLink.startsWith(`/class/${ID}/counter#c=`));
  const code = /#c=(.+)$/.exec(counterLink)![1];
  assert.ok(isCounterCode(ID, code));
  const now = Date.now();
  assert.ok(!isCounterCode(ID, counterCode(ID, now - (COUNTER_SECONDS + 5) * 1000), now));
  assert.ok(!isCounterCode('ffffffffff', code));
});
