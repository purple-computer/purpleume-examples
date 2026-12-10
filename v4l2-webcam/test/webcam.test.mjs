import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { CAMERA_GRANTS, createHandler, parseCameraKeys, VIEWER_GRANTS, WHIP_URL } from '../app.mjs';
import { audioInput, fetchCameraToken, ffmpegArgs, videoInput, Webcam } from '../webcam.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const KEYS = 'front-desk=desk key 0123456789,workshop=shop key 0123456789,short=tooshort';
const VIEWER = 'viewer code 123';

const servers = [];
async function start(maxResolution) {
  const handler = createHandler({ signer, room: 'webcams', cameras: parseCameraKeys(KEYS), viewerPasscode: VIEWER, maxResolution });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => { base = await start('720p'); });
after(() => servers.forEach((s) => s.close()));

const call = (b, path, body, bearer) =>
  fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the viewer page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /USB webcams/);
});

test('CAMERA_KEYS keeps cameras with long enough keys', () => {
  assert.deepEqual([...parseCameraKeys(KEYS).keys()], ['front-desk', 'workshop']);
  assert.equal(parseCameraKeys('').size, 0);
});

test('each webcam gets a publish-only token for its own identity, with its own key only', async () => {
  assert.equal((await call(base, '/api/camera-token', { camera: 'front-desk' })).status, 401);
  assert.equal((await call(base, '/api/camera-token', { camera: 'front-desk' }, 'shop key 0123456789')).status, 401);
  assert.equal((await call(base, '/api/camera-token', { camera: 'short' }, 'tooshort')).status, 401);
  const data = await (await call(base, '/api/camera-token', { camera: 'front-desk' }, 'desk key 0123456789')).json();
  assert.equal(data.whipUrl, WHIP_URL);
  assert.deepEqual([data.width, data.height, data.bitrate], [1280, 720, 1500]);
  const { claims } = decodeToken(data.token);
  assert.equal(claims.room, 'webcams');
  assert.equal(claims.sub, 'webcam-front-desk');
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
});

test('viewers watch only, in the same room class', async () => {
  assert.equal((await call(base, '/api/viewer-token', { passcode: 'nope' })).status, 401);
  const data = await (await call(base, '/api/viewer-token', { passcode: VIEWER })).json();
  const { claims } = decodeToken(data.token);
  assert.deepEqual(claims.grants, VIEWER_GRANTS);
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(data.cameras, ['webcam-front-desk', 'webcam-workshop']);
});

test('a 1080p room asks the webcam for 1080p at a higher bitrate', async () => {
  const b = await start('1080p');
  const data = await (await call(b, '/api/camera-token', { camera: 'workshop' }, 'shop key 0123456789')).json();
  assert.equal(decodeToken(data.token).claims.maxResolution, '1080p');
  assert.deepEqual([data.width, data.height, data.bitrate], [1920, 1080, 3000]);
});

test('the webcam is opened in MJPEG or raw at the room size, on the wall clock', () => {
  const a = videoInput({ video: 'v4l2', format: 'mjpeg', width: 1280, height: 720, fps: 30 });
  assert.deepEqual(a, ['-f', 'v4l2', '-thread_queue_size', '512', '-ts', 'mono2abs', '-input_format', 'mjpeg', '-video_size', '1280x720', '-framerate', '30', '-i', '/dev/video0']);
  assert.equal(videoInput({ video: 'v4l2', device: '/dev/video2', format: 'yuyv422', width: 640, height: 480, fps: 15 }).at(-1), '/dev/video2');
  assert.match(videoInput({ video: 'test', width: 1280, height: 720, fps: 30 }).join(' '), /-f lavfi -i testsrc2=size=1280x720:rate=30/);
  assert.throws(() => videoInput({ video: 'v4l2', format: 'h264', width: 1, height: 1, fps: 1 }), /INPUT_FORMAT must be/);
  assert.throws(() => videoInput({ video: 'x11grab', format: 'mjpeg', width: 1, height: 1, fps: 1 }), /VIDEO must be/);
});

test('the microphone comes from ALSA, PulseAudio, a tone or nowhere', () => {
  assert.deepEqual(audioInput({ audio: 'alsa', device: 'hw:1' }), ['-f', 'alsa', '-thread_queue_size', '1024', '-i', 'hw:1']);
  assert.equal(audioInput({ audio: 'pulse' }).at(-1), 'default');
  assert.match(audioInput({ audio: 'test' }).join(' '), /sine=frequency=440:sample_rate=48000/);
  assert.deepEqual(audioInput({ audio: 'none' }), []);
  assert.throws(() => audioInput({ audio: 'jack' }), /AUDIO must be/);
});

test('FFmpeg encodes for WebRTC viewers and sends over WHIP with the token', () => {
  const video = videoInput({ video: 'v4l2', format: 'mjpeg', width: 1280, height: 720, fps: 30 });
  const a = ffmpegArgs({ video, audio: audioInput({ audio: 'alsa', device: 'hw:1' }), fps: 30, width: 1280, height: 720, bitrate: 1500, token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /-map 0:v:0 -map 1:a:0/);
  assert.match(s, /scale=1280:720:force_original_aspect_ratio=decrease/);
  assert.match(s, /-profile:v baseline .* -bf 0 -g 30 -keyint_min 30/);
  assert.match(s, /-b:v 1500k -maxrate 1500k -bufsize 1500k/);
  assert.match(s, /-c:a libopus -ar 48000 -ac 2/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
});

test('without a microphone, no sound is sent', () => {
  const video = videoInput({ video: 'test', width: 1280, height: 720, fps: 30 });
  const s = ffmpegArgs({ video, audio: [], fps: 30, width: 1280, height: 720, bitrate: 1500, token: 'T', whipUrl: WHIP_URL }).join(' ');
  assert.match(s, /-map 0:v:0 -an/);
  assert.doesNotMatch(s, /libopus|1:a:0/);
});

test('the camera token is asked for with the camera id and key', async () => {
  let seen;
  await fetchCameraToken('https://webcams.example.com', 'front-desk', 'K', async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response('{"token":"T"}');
  });
  assert.deepEqual(seen, ['https://webcams.example.com/api/camera-token', 'Bearer K', '{"camera":"front-desk"}']);
});

test('the webcam starts again quickly after a WHIP session that did not come up', async () => {
  const runs = [];
  const logs = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    if (runs.length === 1) setImmediate(() => { child.stderr.emit('data', 'Could not write header: Network is unreachable\n'); child.emit('exit', 1, null); });
    return child;
  };
  let n = 0;
  const job = new Webcam({ getToken: async () => ({ token: `T${++n}` }), buildArgs: () => [], spawn, log: (m) => logs.push(m), quickRetryMs: 1 });
  const done = job.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 2);
  assert.deepEqual(logs, ['WHIP session did not come up, trying again']);
  job.stop();
  await done;
});
