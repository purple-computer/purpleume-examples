import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, VIEWER_GRANTS } from '../app.mjs';
import { angleGrants, parseAngles, streamKey } from '../cameras.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const ANGLES = parseAngles('main:Main stand,goal-a:Behind goal A,goal-b:Behind goal B');
const CODE = 'ticket 42';

const servers = [];
async function start(overrides = {}) {
  const handler = createHandler({ signer, room: 'match', angles: ANGLES, soundAngle: 'main', eventPasscode: CODE, ...overrides });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => { base = await start(); });
after(() => servers.forEach((s) => s.close()));

const call = (b, path, body) => fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

test('healthz and the viewer page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Match live/);
});

test('ANGLES gives each OBS camera an identity and a label', () => {
  assert.deepEqual(ANGLES.map((a) => a.identity), ['angle-main', 'angle-goal-a', 'angle-goal-b']);
  assert.equal(ANGLES[1].label, 'Behind goal A');
  assert.deepEqual(parseAngles('main,main,Bad:x'), [{ id: 'main', identity: 'angle-main', label: 'main' }]);
});

test('only the sound angle may send sound; the others send their picture', () => {
  assert.deepEqual(angleGrants(ANGLES[0], 'main').sources, ['camera', 'microphone']);
  assert.deepEqual(angleGrants(ANGLES[1], 'main').sources, ['camera']);
  assert.equal(angleGrants(ANGLES[1], 'main').subscribe, false);
});

test('a stream key publishes as its angle, in the room class, for the match', () => {
  const { claims } = decodeToken(streamKey(signer, { room: 'match', angle: ANGLES[2], soundAngle: 'main', hours: 4, maxResolution: '1080p' }));
  assert.equal(claims.room, 'match');
  assert.equal(claims.sub, 'angle-goal-b');
  assert.equal(claims.name, 'Behind goal B');
  assert.equal(claims.maxResolution, '1080p');
  assert.equal(claims.exp - claims.iat, 4 * 3600);
  assert.deepEqual(claims.grants, { publish: true, subscribe: false, sources: ['camera'], message: false });
  const long = decodeToken(streamKey(signer, { room: 'match', angle: ANGLES[0], soundAngle: 'main', hours: 30, maxResolution: '720p' })).claims;
  assert.equal(long.exp - long.iat, 24 * 3600);
});

test('viewers get a watch-only token, the angles and the sound angle, behind the code', async () => {
  assert.equal((await call(base, '/api/viewer-token', { passcode: 'nope' })).status, 401);
  const data = await (await call(base, '/api/viewer-token', { passcode: CODE })).json();
  const { claims } = decodeToken(data.token);
  assert.deepEqual(claims.grants, VIEWER_GRANTS);
  assert.equal(claims.room, 'match');
  assert.equal(claims.maxResolution, '720p');
  assert.match(claims.sub, /^fan-[0-9a-f]{12}$/);
  assert.deepEqual(data.angles.map((a) => a.identity), ['angle-main', 'angle-goal-a', 'angle-goal-b']);
  assert.equal(data.sound, 'angle-main');
});

test('the settings are checked: a sound angle among the angles, a code long enough', async () => {
  const b = await start({ soundAngle: 'roof' });
  assert.equal((await call(b, '/api/viewer-token', { passcode: CODE })).status, 500);
  const c = await start({ eventPasscode: 'short' });
  assert.equal((await call(c, '/api/viewer-token', { passcode: 'short' })).status, 500);
  const d = await start({ signer: null });
  assert.equal((await call(d, '/api/viewer-token', { passcode: CODE })).status, 500);
});

test('only POST, and a burst from one address is held back', async () => {
  assert.equal((await fetch(`${base}/api/viewer-token`)).status, 405);
  const b = await start();
  let last;
  for (let i = 0; i < 31; i++) last = await call(b, '/api/viewer-token', { passcode: 'nope' });
  assert.equal(last.status, 429);
});
