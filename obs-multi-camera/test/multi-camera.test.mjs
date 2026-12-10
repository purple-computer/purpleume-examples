import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, PROGRAM_TOPIC, WATCH_GRANTS } from '../app.mjs';
import { CAMERA_GRANTS, parseCameras, streamKey } from '../cameras.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const CAMERAS = parseCameras('wide:Wide shot,close:Close-up');
const DIRECTOR = 'director code 1';
const VIEWER = 'viewer code 123';

const servers = [];
let sent = [];
async function start(overrides = {}) {
  const handler = createHandler({
    signer,
    sendMessage: async (room, message) => { sent.push([room, message]); },
    room: 'multi-camera',
    cameras: CAMERAS,
    directorPasscode: DIRECTOR,
    viewerPasscode: VIEWER,
    log: () => {},
    ...overrides,
  });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => { base = await start(); });
after(() => servers.forEach((s) => s.close()));

const call = (b, path, body) => fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

test('healthz, the viewer page and the director page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /<title>Live/);
  assert.match(await (await fetch(`${base}/director`)).text(), /<title>Director/);
});

test('CAMERAS gives each OBS an identity and a label', () => {
  assert.deepEqual(parseCameras('wide:Wide shot, close ,Bad Id:x,wide:again'), [
    { id: 'wide', identity: 'cam-wide', label: 'Wide shot' },
    { id: 'close', identity: 'cam-close', label: 'close' },
  ]);
  assert.deepEqual(parseCameras(''), []);
});

test('a stream key publishes as its camera, in the room class, for the production', () => {
  const { claims } = decodeToken(streamKey(signer, { room: 'multi-camera', camera: CAMERAS[1], hours: 6, maxResolution: '1080p' }));
  assert.equal(claims.room, 'multi-camera');
  assert.equal(claims.sub, 'cam-close');
  assert.equal(claims.name, 'Close-up');
  assert.equal(claims.maxResolution, '1080p');
  assert.equal(claims.exp - claims.iat, 6 * 3600);
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
  const long = decodeToken(streamKey(signer, { room: 'r', camera: CAMERAS[0], hours: 48, maxResolution: '720p' })).claims;
  assert.equal(long.exp - long.iat, 24 * 3600);
});

test('the settings are checked: passcodes long enough and not the same', async () => {
  const b = await start({ viewerPasscode: DIRECTOR });
  assert.equal((await call(b, '/api/viewer-token', { passcode: DIRECTOR })).status, 500);
  const c = await start({ cameras: [] });
  assert.equal((await call(c, '/api/director-token', { passcode: DIRECTOR })).status, 500);
});

test('viewers and the director watch only, each behind their passcode', async () => {
  assert.equal((await call(base, '/api/viewer-token', { passcode: DIRECTOR })).status, 401);
  assert.equal((await call(base, '/api/director-token', { passcode: VIEWER })).status, 401);
  const v = await (await call(base, '/api/viewer-token', { passcode: VIEWER })).json();
  const d = await (await call(base, '/api/director-token', { passcode: DIRECTOR })).json();
  for (const [data, prefix] of [[v, 'viewer'], [d, 'director']]) {
    const { claims } = decodeToken(data.token);
    assert.deepEqual(claims.grants, WATCH_GRANTS);
    assert.equal(claims.maxResolution, '720p');
    assert.match(claims.sub, new RegExp(`^${prefix}-[0-9a-f]{12}$`));
    assert.deepEqual(data.cameras, [{ identity: 'cam-wide', label: 'Wide shot' }, { identity: 'cam-close', label: 'Close-up' }]);
  }
});

test('the first camera is on air until the director takes another', async () => {
  const b = await start();
  sent = [];
  assert.equal((await (await call(b, '/api/viewer-token', { passcode: VIEWER })).json()).program, 'cam-wide');
  assert.equal((await call(b, '/api/program', { passcode: VIEWER, camera: 'cam-close' })).status, 401);
  assert.equal((await call(b, '/api/program', { passcode: DIRECTOR, camera: 'cam-nope' })).status, 400);
  assert.deepEqual(sent, []);
  const res = await (await call(b, '/api/program', { passcode: DIRECTOR, camera: 'cam-close' })).json();
  assert.equal(res.program, 'cam-close');
  assert.deepEqual(sent, [['multi-camera', { payload: '{"program":"cam-close"}', topic: PROGRAM_TOPIC }]]);
  // A viewer who joins later starts on the camera on air.
  assert.equal((await (await call(b, '/api/viewer-token', { passcode: VIEWER })).json()).program, 'cam-close');
});

test('taking a camera before anyone is in the room still sets the program', async () => {
  const logs = [];
  const b = await start({
    sendMessage: async () => { throw Object.assign(new Error('room not found'), { code: 'not_found' }); },
    log: (m) => logs.push(m),
  });
  assert.equal((await call(b, '/api/program', { passcode: DIRECTOR, camera: 'cam-close' })).status, 200);
  assert.deepEqual(logs, []);
  assert.equal((await (await call(b, '/api/director-token', { passcode: DIRECTOR })).json()).program, 'cam-close');
});

test('only POST, and a burst from one address is held back', async () => {
  assert.equal((await fetch(`${base}/api/program`)).status, 405);
  const b = await start();
  let last;
  for (let i = 0; i < 61; i++) last = await call(b, '/api/viewer-token', { passcode: 'nope' });
  assert.equal(last.status, 429);
});
