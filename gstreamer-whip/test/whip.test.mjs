import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, DEVICE_GRANTS, parseDeviceKeys, VIEWER_GRANTS, WHIP_URL } from '../app.mjs';
import { audioSource, fetchDeviceToken, pipelineArgs, Publisher, videoSource } from '../publish.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const KEYS = 'lab-pi=lab key 0123456789,ci-runner=ci key 0123456789,short=tooshort';
const VIEWER = 'viewer code 123';

const servers = [];
async function start(maxResolution) {
  const handler = createHandler({ signer, room: 'gstreamer-whip', devices: parseDeviceKeys(KEYS), viewerPasscode: VIEWER, maxResolution });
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
  assert.match(await (await fetch(`${base}/`)).text(), /GStreamer devices/);
});

test('without the settings the API refuses to mint', async () => {
  const handler = createHandler({ signer: null, room: 'r', devices: new Map(), viewerPasscode: '' });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  const res = await call(`http://127.0.0.1:${server.address().port}`, '/api/viewer-token', { passcode: 'x' });
  assert.equal(res.status, 500);
});

test('DEVICE_KEYS keeps devices with long enough keys', () => {
  assert.deepEqual([...parseDeviceKeys(KEYS).keys()], ['lab-pi', 'ci-runner']);
  assert.equal(parseDeviceKeys('').size, 0);
  assert.equal(parseDeviceKeys('Bad Name=0123456789abcdef').size, 0);
});

test('each device gets a publish-only token for its own identity, with its own key only', async () => {
  assert.equal((await call(base, '/api/device-token', { device: 'lab-pi' })).status, 401);
  assert.equal((await call(base, '/api/device-token', { device: 'lab-pi' }, 'ci key 0123456789')).status, 401);
  assert.equal((await call(base, '/api/device-token', { device: 'short' }, 'tooshort')).status, 401);
  const data = await (await call(base, '/api/device-token', { device: 'lab-pi' }, 'lab key 0123456789')).json();
  assert.equal(data.whipUrl, WHIP_URL);
  assert.deepEqual([data.width, data.height, data.bitrate], [1280, 720, 1500]);
  const { claims } = decodeToken(data.token);
  assert.equal(claims.room, 'gstreamer-whip');
  assert.equal(claims.sub, 'gst-lab-pi');
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(claims.grants, DEVICE_GRANTS);
});

test('viewers watch only, in the same room class', async () => {
  assert.equal((await call(base, '/api/viewer-token', { passcode: 'nope' })).status, 401);
  const data = await (await call(base, '/api/viewer-token', { passcode: VIEWER })).json();
  const { claims } = decodeToken(data.token);
  assert.deepEqual(claims.grants, VIEWER_GRANTS);
  assert.equal(claims.maxResolution, '720p');
  assert.match(claims.sub, /^viewer-[0-9a-f]{12}$/);
  assert.deepEqual(data.devices, ['gst-lab-pi', 'gst-ci-runner']);
});

test('a 1080p room sends 1080p pictures at a higher bitrate', async () => {
  const b = await start('1080p');
  const data = await (await call(b, '/api/device-token', { device: 'ci-runner' }, 'ci key 0123456789')).json();
  assert.equal(decodeToken(data.token).claims.maxResolution, '1080p');
  assert.deepEqual([data.width, data.height, data.bitrate], [1920, 1080, 3000]);
});

test('only POST, and a burst from one address is held back', async () => {
  assert.equal((await fetch(`${base}/api/viewer-token`)).status, 405);
  const b = await start('720p');
  let last;
  for (let i = 0; i < 31; i++) last = await call(b, '/api/viewer-token', { passcode: 'nope' });
  assert.equal(last.status, 429);
});

test('each source ends in raw video of the room size', () => {
  const s = { width: 1280, height: 720, fps: 30, label: 'lab-pi' };
  assert.match(videoSource({ ...s, source: 'test' }).join(' '), /^videotestsrc is-live=true .* video\/x-raw,width=1280,height=720,framerate=30\/1 ! clockoverlay text=lab-pi/);
  assert.match(videoSource({ ...s, source: 'v4l2' }).join(' '), /^v4l2src device=\/dev\/video0 ! decodebin ! .* video\/x-raw,width=1280,height=720,framerate=30\/1$/);
  assert.match(videoSource({ ...s, source: 'v4l2', device: '/dev/video2' }).join(' '), /device=\/dev\/video2/);
  assert.match(videoSource({ ...s, source: 'libcamera' }).join(' '), /^libcamerasrc ! /);
  assert.match(videoSource({ ...s, source: 'avf', device: '1' }).join(' '), /^avfvideosrc device-index=1 /);
  assert.match(videoSource({ ...s, source: 'mf' }).join(' '), /^mfvideosrc ! /);
  assert.throws(() => videoSource({ ...s, source: 'rtsp' }), /SOURCE must be/);
});

test('the audio source is a tone, the default input, an ALSA device or none', () => {
  assert.equal(audioSource({ audio: 'test' })[0], 'audiotestsrc');
  assert.deepEqual(audioSource({ audio: 'auto' }), ['autoaudiosrc']);
  assert.deepEqual(audioSource({ audio: 'alsa', audioDevice: 'hw:1' }), ['alsasrc', 'device=hw:1']);
  assert.equal(audioSource({ audio: 'none' }), null);
  assert.throws(() => audioSource({ audio: 'jack' }), /AUDIO must be/);
});

test('the pipeline encodes what WebRTC viewers decode and hands both tracks to whipsink', () => {
  const video = videoSource({ source: 'test', width: 1280, height: 720, fps: 30, label: 'x' });
  const a = pipelineArgs({ video, audio: audioSource({ audio: 'test' }), fps: 30, bitrate: 1500, token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a[0], '-e');
  assert.match(s, /x264enc tune=zerolatency speed-preset=veryfast bframes=0 key-int-max=30 bitrate=1500 ! video\/x-h264,profile=constrained-baseline ! rtph264pay config-interval=-1 aggregate-mode=zero-latency mtu=1200 ! whip\.sink_0/);
  assert.match(s, /audio\/x-raw,rate=48000,channels=2 ! opusenc bitrate=64000 ! rtpopuspay ! whip\.sink_1/);
  assert.deepEqual(a.slice(-5), ['whipsink', 'name=whip', 'use-link-headers=true', `whip-endpoint=${WHIP_URL}`, 'auth-token=TOKEN']);
});

test('VP8 instead of H.264, and a pipeline without sound', () => {
  const video = videoSource({ source: 'test', width: 1920, height: 1080, fps: 25, label: 'x' });
  const s = pipelineArgs({ video, audio: null, encoder: 'vp8', fps: 25, bitrate: 3000, token: 'T', whipUrl: WHIP_URL }).join(' ');
  assert.match(s, /vp8enc deadline=1 .* target-bitrate=3000000 keyframe-max-dist=25 ! rtpvp8pay mtu=1200/);
  assert.doesNotMatch(s, /x264enc|whip\.sink_1/);
});

test('the device token is asked for with the device id and key', async () => {
  let seen;
  await fetchDeviceToken('https://whip.example.com', 'lab-pi', 'K', async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response('{"token":"T"}');
  });
  assert.deepEqual(seen, ['https://whip.example.com/api/device-token', 'Bearer K', '{"device":"lab-pi"}']);
  await assert.rejects(fetchDeviceToken('https://whip.example.com', 'lab-pi', 'K', async () => new Response('no', { status: 401 })), /HTTP 401/);
});

test('the pipeline starts again with a fresh token after it stops', async () => {
  const runs = [];
  const logs = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    if (runs.length === 1) setImmediate(() => { child.stderr.emit('data', 'ERROR: from element /GstPipeline:pipeline0/GstWhipSink:whip: Server returned error\n'); child.emit('exit', 1, null); });
    return child;
  };
  let n = 0;
  const job = new Publisher({ getToken: async () => ({ token: `T${++n}` }), buildArgs: () => [], spawn, log: (m) => logs.push(m) });
  job.backoff = 1;
  const done = job.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 2);
  assert.match(logs[0], /exited with 1: ERROR: from element/);
  job.stop();
  await done;
});
