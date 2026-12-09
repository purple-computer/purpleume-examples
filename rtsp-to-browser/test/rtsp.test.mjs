import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { CAMERA_GRANTS, createHandler, parseCameraIds, VIEWER_GRANTS, WHIP_URL } from '../app.mjs';
import { Camera, fetchCameraToken, ffmpegArgs, parseCameraUrls, redact } from '../gateway.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const GATEWAY = 'gateway key 0123456789';
const VIEWER = 'viewer passcode 1234';

let server;
let base;
before(async () => {
  const handler = createHandler({ signer: new AccessToken({ apiSecret: SECRET }), room: 'site-1', cameras: ['front-door', 'parking'], gatewayKey: GATEWAY, viewerPasscode: VIEWER });
  server = createServer(handler).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (path, body, bearer) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the viewer page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /Site cameras/);
  assert.match(page, /sha384-/);
  assert.equal((await fetch(`${base}/api/viewer-token`)).status, 405);
});

test('a camera gets a camera-only token as cam-<id>, with the gateway key and a known id only', async () => {
  assert.equal((await call('/api/camera-token', { camera: 'front-door' })).status, 401);
  assert.equal((await call('/api/camera-token', { camera: 'front-door' }, VIEWER)).status, 401);
  assert.equal((await call('/api/camera-token', { camera: 'garage' }, GATEWAY)).status, 404);
  const { token, whipUrl } = await (await call('/api/camera-token', { camera: 'front-door' }, GATEWAY)).json();
  assert.equal(whipUrl, WHIP_URL);
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'site-1');
  assert.equal(claims.sub, 'cam-front-door');
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
});

test('a viewer only watches, and learns which cameras to expect', async () => {
  assert.equal((await call('/api/viewer-token', { name: 'Ada', passcode: GATEWAY })).status, 401);
  assert.equal((await call('/api/viewer-token', { name: ' ', passcode: VIEWER })).status, 400);
  const v = await (await call('/api/viewer-token', { name: 'Ada', passcode: VIEWER })).json();
  const { claims } = decodeToken(v.token);
  assert.deepEqual(claims.grants, VIEWER_GRANTS);
  assert.match(claims.sub, /^viewer-[0-9a-f]{12}$/);
  assert.deepEqual(v.cameras, [{ id: 'front-door', identity: 'cam-front-door' }, { id: 'parking', identity: 'cam-parking' }]);
  // Same room class for every token: maxResolution absent means 720p.
  assert.equal(claims.maxResolution, undefined);
});

test('without the settings the API answers 500 and says what is missing', async () => {
  const s = createServer(createHandler({ signer: null, room: 'r', cameras: [], gatewayKey: '', viewerPasscode: '' })).listen(0);
  await new Promise((r) => s.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/viewer-token`, { method: 'POST', body: '{}' });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /GATEWAY_KEY/);
  s.close();
});

test('camera ids and addresses are checked; passwords stay out of the log', () => {
  assert.deepEqual(parseCameraIds('front-door, parking'), ['front-door', 'parking']);
  assert.throws(() => parseCameraIds('Front Door'), /camera id/);
  const cams = parseCameraUrls('front-door=rtsp://admin:s3cret@192.168.1.20:554/stream1; parking=rtsp://192.168.1.21/h264');
  assert.deepEqual(cams.map((c) => c.id), ['front-door', 'parking']);
  assert.throws(() => parseCameraUrls('x=http://cam'), /rtsp/);
  assert.throws(() => parseCameraUrls(''), /CAMERA_URLS/);
  const msg = redact('rtsp://admin:s3cret@192.168.1.20:554/stream1: Connection refused', cams[0].url);
  assert.equal(msg, 'rtsp://192.168.1.20:554/stream1: Connection refused');
  assert.doesNotMatch(redact('error at admin:s3cret@192.168.1.20', cams[0].url), /s3cret/);
});

test('FFmpeg pulls RTSP over TCP and sends H.264 Constrained Baseline without B-frames over WHIP', () => {
  const a = ffmpegArgs({ url: 'rtsp://192.168.1.21/h264', fps: 15, bitrate: '1000k', token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /-rtsp_transport tcp -timeout 5000000 .*-i rtsp:\/\/192\.168\.1\.21\/h264/);
  assert.match(s, /-map 0:v:0 -an/);
  assert.match(s, /-c:v libx264 -profile:v baseline/);
  assert.match(s, /-bf 0 -g 15 -keyint_min 15/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
});

test('the camera token is asked for with the gateway key and the camera id', async () => {
  let seen;
  await fetchCameraToken('https://cams.example.com', 'K', 'parking', async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response('{"token":"T","whipUrl":"w"}');
  });
  assert.deepEqual(seen, ['https://cams.example.com/api/camera-token', 'Bearer K', '{"camera":"parking"}']);
});

test('a camera that drops is started again with a fresh token, and its password is not logged', async () => {
  const runs = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    setImmediate(() => { child.stderr.emit('data', 'rtsp://admin:pw@10.0.0.5/s: Connection refused\n'); child.emit('exit', 1, null); });
    return child;
  };
  const logs = [];
  let n = 0;
  const cam = new Camera({ id: 'parking', redactUrl: 'rtsp://admin:pw@10.0.0.5/s', getToken: async () => ({ token: `T${++n}`, whipUrl: WHIP_URL }), buildArgs: () => [], spawn, log: (l) => logs.push(l), minRetryMs: 1, maxRetryMs: 4 });
  const done = cam.run();
  while (runs.length < 3) await new Promise((r) => setTimeout(r, 2));
  cam.stop();
  await done;
  assert.ok(n >= 3);
  assert.equal(logs[0], 'parking: ffmpeg exited with 1: rtsp://10.0.0.5/s: Connection refused');
  assert.ok(logs.every((l) => !l.includes('pw')));
});
