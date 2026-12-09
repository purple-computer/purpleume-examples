import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, ApiError, decodeToken } from '@purpleume/server';

import { CAMERA_GRANTS, CAMERA_IDENTITY, createHandler, STUDENT_GRANTS, TEACHER_GRANTS, WHIP_URL } from '../app.mjs';
import { CameraStream, captureArgs, fetchCameraToken, ffmpegArgs } from '../camera.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const CAMERA_KEY = 'camera key 0123456789';
const TEACHER = 'teacher passcode 123';
const STUDENT = 'student passcode 456';

const calls = { mute: [], close: [] };
const client = {
  participants: {
    mute: async (room, identity, req) => {
      if (identity === 'student-ffffffffffff') throw new ApiError({ status: 404, code: 'not_found', message: 'participant not found' });
      calls.mute.push([room, identity, req]);
    },
  },
  rooms: { close: async (room) => { calls.close.push(room); } },
};

let server;
let base;
before(async () => {
  const handler = createHandler({ signer, client, apiSecret: SECRET, room: 'classroom-204', classroomName: 'Room 204', cameraKey: CAMERA_KEY, teacherPasscode: TEACHER, studentPasscode: STUDENT });
  server = createServer(handler).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (path, body, bearer) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the two pages answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Join the class/);
  assert.match(await (await fetch(`${base}/teacher`)).text(), /Teacher panel/);
});

test('the classroom PC gets a publish-only token with its key, and nothing without it', async () => {
  assert.equal((await call('/api/camera-token')).status, 401);
  assert.equal((await call('/api/camera-token', {}, TEACHER)).status, 401);
  const res = await call('/api/camera-token', {}, CAMERA_KEY);
  assert.equal(res.status, 200);
  const { token, whipUrl } = await res.json();
  assert.equal(whipUrl, WHIP_URL);
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'classroom-204');
  assert.equal(claims.sub, CAMERA_IDENTITY);
  assert.equal(claims.name, 'Room 204');
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
  assert.ok(claims.exp - claims.iat <= 24 * 3600);
});

test('students get a microphone-only token with the passcode, and keep their identity', async () => {
  assert.equal((await call('/api/student-token', { name: 'Ada', passcode: 'nope' })).status, 401);
  assert.equal((await call('/api/student-token', { name: ' ', passcode: STUDENT })).status, 400);
  const first = await (await call('/api/student-token', { name: 'Ada', passcode: STUDENT })).json();
  const a = decodeToken(first.token).claims;
  assert.deepEqual(a.grants, STUDENT_GRANTS);
  assert.deepEqual(a.grants.sources, ['microphone']);
  assert.match(a.sub, /^student-[0-9a-f]{12}$/);
  const again = await (await call('/api/student-token', { name: 'Ada', passcode: STUDENT, seat: first.seat })).json();
  assert.equal(decodeToken(again.token).claims.sub, a.sub);
  assert.equal((await call('/api/student-token', { name: 'Ada', passcode: STUDENT, seat: 'student-000000000000.forged' })).status, 400);
});

test('the teacher token shares a screen and sends messages; a student passcode is not enough', async () => {
  assert.equal((await call('/api/teacher-token', {}, STUDENT)).status, 401);
  const { token } = await (await call('/api/teacher-token', {}, TEACHER)).json();
  const { claims } = decodeToken(token);
  assert.equal(claims.sub, 'teacher');
  assert.deepEqual(claims.grants, TEACHER_GRANTS);
});

test('mute and unmute go to the REST API for students only', async () => {
  assert.equal((await call('/api/mute', { identity: 'student-0123456789ab' }, STUDENT)).status, 401);
  assert.equal((await call('/api/mute', { identity: CAMERA_IDENTITY }, TEACHER)).status, 400);
  assert.equal((await call('/api/mute', { identity: 'student-0123456789ab', muted: true }, TEACHER)).status, 200);
  assert.equal((await call('/api/mute', { identity: 'student-0123456789ab', muted: false }, TEACHER)).status, 200);
  assert.deepEqual(calls.mute, [
    ['classroom-204', 'student-0123456789ab', { muted: true, sources: ['microphone'] }],
    ['classroom-204', 'student-0123456789ab', { muted: false, sources: ['microphone'] }],
  ]);
  assert.equal((await call('/api/mute', { identity: 'student-ffffffffffff' }, TEACHER)).status, 404);
});

test('ending the lesson closes the room', async () => {
  assert.equal((await call('/api/end', {}, STUDENT)).status, 401);
  assert.equal((await call('/api/end', {}, TEACHER)).status, 200);
  assert.deepEqual(calls.close, ['classroom-204']);
});

test('without the settings the API answers 500', async () => {
  const h = createHandler({ signer: null, client: null, apiSecret: '', room: 'r', classroomName: 'r', cameraKey: '', teacherPasscode: '', studentPasscode: '' });
  const s = createServer(h).listen(0);
  await new Promise((r) => s.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/camera-token`, { method: 'POST' });
  assert.equal(res.status, 500);
  s.close();
});

test('FFmpeg gets the capture input and the encoder settings of the WHIP docs', () => {
  const a = ffmpegArgs({ capture: 'linux', token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /-f v4l2 .* -i \/dev\/video0 .* -f alsa -i default/);
  assert.match(s, /-map 0:v:0 -map 1:a:0/);
  assert.match(s, /-c:v libx264 -profile:v baseline/);
  assert.match(s, /-bf 0 -g 60/);
  assert.match(s, /-c:a libopus -ar 48000/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
  assert.match(ffmpegArgs({ capture: 'windows', video: 'Cam', audio: 'Mic', token: 'T', whipUrl: WHIP_URL }).join(' '), /-f dshow .* -i video=Cam:audio=Mic -map 0:v:0 -map 0:a:0/);
  assert.match(captureArgs({ capture: 'mac' }).join(' '), /-f avfoundation .* -i 0:0/);
  assert.match(captureArgs({ capture: 'test' }).join(' '), /testsrc2/);
  assert.throws(() => captureArgs({ capture: 'other' }), /CAPTURE must be/);
});

test('the camera token is fetched with the camera key', async () => {
  let seen;
  const fake = async (url, init) => {
    seen = [String(url), init.headers.authorization];
    return new Response(JSON.stringify({ token: 'T', whipUrl: WHIP_URL }), { status: 200 });
  };
  assert.deepEqual(await fetchCameraToken('https://class.example.com', 'K', fake), { token: 'T', whipUrl: WHIP_URL });
  assert.deepEqual(seen, ['https://class.example.com/api/camera-token', 'Bearer K']);
  await assert.rejects(fetchCameraToken('https://class.example.com', 'K', async () => new Response('no', { status: 401 })), /HTTP 401/);
});

/** A stand-in for FFmpeg that fails the first time like a WHIP session that did not come up. */
function fakeSpawn(stderrs) {
  const runs = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push({ cmd, args, child });
    const text = stderrs[runs.length - 1];
    if (text !== undefined) setImmediate(() => { child.stderr.emit('data', text); child.emit('exit', 1, null); });
    return child;
  };
  return { spawn, runs };
}

test('the stream asks for a fresh token on every start and retries a WHIP session that did not come up', async () => {
  const { spawn, runs } = fakeSpawn(['[out#0/whip] Could not write header: Network is unreachable\n']);
  let tokens = 0;
  const logs = [];
  const stream = new CameraStream({
    getToken: async () => ({ token: `T${++tokens}`, whipUrl: WHIP_URL }),
    buildArgs: ({ token, whipUrl }) => ffmpegArgs({ capture: 'test', token, whipUrl }),
    spawn,
    log: (l) => logs.push(l),
    quickRetryMs: 1,
  });
  const done = stream.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(tokens, 2);
  assert.equal(runs[1].args[runs[1].args.indexOf('-authorization') + 1], 'T2');
  assert.match(logs[0], /did not come up/);
  stream.stop();
  await done;
  assert.equal(runs.length, 2);
});
