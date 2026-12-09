import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { ApiError, decodeToken } from '@purpleume/server';

import { createApp, TOKEN_TTL } from '../app.mjs';
import { Classes, TEACHER_IDENTITY } from '../classes.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const teacherPasscode = 'correct horse';

// The REST client, replaced: the calls are recorded instead of sent.
const calls = [];
let absent = false;
const notFound = () => new ApiError({ status: 404, code: 'not_found', message: 'not found' });
const rest = {
  participants: { mute: async (...args) => { if (absent) throw notFound(); calls.push(['mute', ...args]); } },
  rooms: {
    sendMessage: async (...args) => { if (absent) throw notFound(); calls.push(['sendMessage', ...args]); },
    close: async (...args) => { calls.push(['close', ...args]); },
  },
};
let classes;
let server;
let base;

before(async () => {
  classes = new Classes();
  server = createApp({ apiSecret, teacherPasscode, rest, classes, limitPerMinute: 10_000, teacherLimit: 10_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  calls.length = 0;
  absent = false;
});

const post = (path, cookie, body) =>
  fetch(base + path, {
    method: 'POST',
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];
const claims = async (res) => decodeToken((await res.json()).token).claims;

async function startClass() {
  const res = await post('/api/teacher', null, { passcode: teacherPasscode });
  assert.equal(res.status, 200);
  const { code } = await res.json();
  return { teacher: cookieOf(res), code, room: classes.get(code).room };
}

async function joinAs(code, name = 'Ada') {
  const res = await post('/api/join', null, { code, name });
  assert.equal(res.status, 200);
  const cookie = cookieOf(res);
  const identity = (await claims(await post('/api/token', cookie))).sub;
  return { cookie, identity };
}

test('healthz answers 200, the page and the browser SDK are served', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Online class/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
});

test('a wrong passcode starts no class', async () => {
  for (const passcode of ['wrong', '', 123, undefined]) {
    assert.equal((await post('/api/teacher', null, { passcode })).status, 401);
  }
});

test("the teacher's token allows camera, microphone and screen in the class's room", async () => {
  const { teacher, code, room } = await startClass();
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.match(room, /^class-[0-9a-f-]{36}$/);
  const res = await post('/api/token', teacher);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const c = await claims(res);
  assert.equal(c.room, room);
  assert.equal(c.sub, TEACHER_IDENTITY);
  assert.equal(c.name, 'Teacher');
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
  assert.equal(c.moderation, true);
  assert.equal(c.exp - c.iat, TOKEN_TTL);
});

test('a student joins with the code and gets a token that cannot publish', async () => {
  const { code, room } = await startClass();
  assert.equal((await post('/api/join', null, { code: 'ZZZZZZ', name: 'Ada' })).status, 404);
  assert.equal((await post('/api/join', null, { code, name: '  \u0007 ' })).status, 400);
  const res = await post('/api/join', null, { code: code.toLowerCase(), name: ' Ada​  Lovelace ' });
  assert.equal(res.status, 200);
  const c = await claims(await post('/api/token', cookieOf(res)));
  assert.equal(c.room, room);
  assert.match(c.sub, /^s-[0-9a-f-]{36}$/);
  assert.equal(c.name, 'Ada Lovelace');
  assert.deepEqual(c.grants, { publish: false, subscribe: true, sources: [], message: true });
  // Without a session, or with a forged one, there is no token.
  assert.equal((await post('/api/token')).status, 404);
  assert.equal((await post('/api/token', 'online-class-session=forged')).status, 404);
});

test('allow to speak: mute lifted, a message from the server, and a token that publishes', async () => {
  const { teacher, code, room } = await startClass();
  const student = await joinAs(code);
  const res = await post('/api/speak', teacher, { identity: student.identity, allowed: true });
  assert.deepEqual(await res.json(), { allowed: true, delivered: true });
  assert.deepEqual(calls, [
    ['mute', room, student.identity, { muted: false, sources: ['camera', 'microphone'] }],
    ['sendMessage', room, { topic: 'speak', payload: '{"allowed":true}', to: [student.identity] }],
  ]);
  const c = await claims(await post('/api/token', student.cookie));
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  assert.equal((await (await fetch(`${base}/api/me`, { headers: { cookie: student.cookie } })).json()).allowed, true);

  calls.length = 0;
  await post('/api/speak', teacher, { identity: student.identity, allowed: false });
  assert.deepEqual(calls[0], ['mute', room, student.identity, { muted: true, sources: ['camera', 'microphone'] }]);
  assert.equal((await claims(await post('/api/token', student.cookie))).grants.publish, false);
});

test('a student who is not connected right now is reported as not delivered', async () => {
  const { teacher, code } = await startClass();
  const student = await joinAs(code);
  absent = true;
  const res = await post('/api/speak', teacher, { identity: student.identity, allowed: true });
  assert.deepEqual(await res.json(), { allowed: true, delivered: false });
});

test('only the teacher of the class can allow speaking or end the class', async () => {
  const a = await startClass();
  const b = await startClass();
  const student = await joinAs(a.code);
  assert.equal((await post('/api/speak', student.cookie, { identity: student.identity, allowed: true })).status, 403);
  assert.equal((await post('/api/speak', b.teacher, { identity: student.identity, allowed: true })).status, 404, 'another class');
  assert.equal((await post('/api/end', student.cookie)).status, 403);
  assert.deepEqual(calls, []);
});

test('ending the class closes the room, and no more tokens are given', async () => {
  const { teacher, code, room } = await startClass();
  const student = await joinAs(code);
  assert.equal((await post('/api/end', teacher)).status, 204);
  assert.deepEqual(calls, [['close', room]]);
  assert.equal((await post('/api/token', student.cookie)).status, 410);
  assert.deepEqual(await (await fetch(`${base}/api/me`, { headers: { cookie: student.cookie } })).json(), { role: null, ended: true });
  assert.equal((await post('/api/join', null, { code, name: 'Late' })).status, 404);
});

test('leaving ends the session', async () => {
  const { code } = await startClass();
  const student = await joinAs(code);
  assert.equal((await post('/api/leave', student.cookie)).status, 204);
  assert.equal((await post('/api/token', student.cookie)).status, 404);
});

test('the passcode cannot be guessed by trying: 10 tries per address in 10 minutes', async () => {
  const strict = createApp({ apiSecret, teacherPasscode, rest }).listen(0);
  await new Promise((r) => strict.once('listening', r));
  const url = `http://127.0.0.1:${strict.address().port}/api/teacher`;
  const tryOnce = (passcode) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
  try {
    for (let i = 0; i < 10; i++) assert.equal((await tryOnce('wrong')).status, 401);
    assert.equal((await tryOnce(teacherPasscode)).status, 429);
  } finally {
    strict.close();
  }
});

test('without the settings, healthz works and the API says what to set', async () => {
  for (const [config, want] of [
    [{ apiSecret: '', teacherPasscode }, /PURPLEUME_API_SECRET/],
    [{ apiSecret, teacherPasscode: 'short' }, /TEACHER_PASSCODE/],
  ]) {
    const bare = createApp(config).listen(0);
    await new Promise((r) => bare.once('listening', r));
    const url = `http://127.0.0.1:${bare.address().port}`;
    try {
      assert.equal((await fetch(`${url}/healthz`)).status, 200);
      const res = await fetch(`${url}/api/token`, { method: 'POST' });
      assert.equal(res.status, 500);
      assert.match((await res.json()).error, want);
    } finally {
      bare.close();
    }
  }
});
