import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { CAMERA_GRANTS, createHandler, parseScreenKeys, SCREEN_GRANTS, SCREEN_TTL, WHEP_URL, whepUrlFor } from '../app.mjs';
import { fetchScreenToken, pipelineArgs, Player } from '../play.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const KEYS = 'lobby=lobby key 0123456789,cafeteria=cafe key 0123456789,short=tooshort';
const CAMERA = 'camera code 123';

const servers = [];
async function start(overrides = {}) {
  const handler = createHandler({ signer, room: 'lobby-signage', stage: 'stage', screens: parseScreenKeys(KEYS), cameraPasscode: CAMERA, ...overrides });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => { base = await start(); });
after(() => servers.forEach((s) => s.close()));

const call = (b, path, body, bearer) =>
  fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the camera page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Stage camera/);
});

test('without the settings the API refuses to mint', async () => {
  const b = await start({ signer: null });
  assert.equal((await call(b, '/api/camera-token', { passcode: CAMERA })).status, 500);
  const c = await start({ stage: 'has spaces' });
  assert.equal((await call(c, '/api/camera-token', { passcode: CAMERA })).status, 500);
});

test('SCREEN_KEYS keeps screens with long enough keys', () => {
  assert.deepEqual([...parseScreenKeys(KEYS).keys()], ['lobby', 'cafeteria']);
  assert.equal(parseScreenKeys(undefined).size, 0);
});

test('the WHEP address plays only the stage camera and microphone', () => {
  const url = new URL(whepUrlFor('stage'));
  assert.equal(url.origin + url.pathname, WHEP_URL);
  assert.deepEqual(url.searchParams.getAll('identity'), ['stage']);
  assert.deepEqual(url.searchParams.getAll('source'), ['camera', 'microphone']);
});

test('each screen gets a short watch-only token for its own identity, with its own key only', async () => {
  assert.equal((await call(base, '/api/screen-token', { screen: 'lobby' })).status, 401);
  assert.equal((await call(base, '/api/screen-token', { screen: 'lobby' }, 'cafe key 0123456789')).status, 401);
  assert.equal((await call(base, '/api/screen-token', { screen: 'short' }, 'tooshort')).status, 401);
  const data = await (await call(base, '/api/screen-token', { screen: 'lobby' }, 'lobby key 0123456789')).json();
  assert.equal(data.whepUrl, whepUrlFor('stage'));
  const { claims } = decodeToken(data.token);
  assert.equal(claims.room, 'lobby-signage');
  assert.equal(claims.sub, 'screen-lobby');
  assert.deepEqual(claims.grants, SCREEN_GRANTS);
  assert.equal(claims.exp - claims.iat, SCREEN_TTL);
});

test('the camera page publishes as the stage, behind the passcode', async () => {
  assert.equal((await call(base, '/api/camera-token', { passcode: 'nope' })).status, 401);
  const data = await (await call(base, '/api/camera-token', { passcode: CAMERA })).json();
  const { claims } = decodeToken(data.token);
  assert.equal(claims.sub, 'stage');
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
  assert.deepEqual(data.screens, ['screen-lobby', 'screen-cafeteria']);
});

test('only POST, and a burst from one address is held back', async () => {
  assert.equal((await fetch(`${base}/api/camera-token`)).status, 405);
  const b = await start();
  let last;
  for (let i = 0; i < 31; i++) last = await call(b, '/api/camera-token', { passcode: 'nope' });
  assert.equal(last.status, 429);
});

test('the pipeline plays the WHEP address with the token and draws to the chosen sink', () => {
  const a = pipelineArgs({ whepUrl: 'https://w.example/whep?identity=stage', token: 'TOKEN', video: 'kms', audio: 'alsa' });
  const s = a.join(' ');
  assert.equal(a[0], 'whepclientsrc');
  assert.ok(a.includes('stun-server=stun://127.0.0.1:9'));
  assert.ok(a.includes('signaller::whep-endpoint=https://w.example/whep?identity=stage'));
  assert.ok(a.includes('signaller::auth-token=TOKEN'));
  assert.match(s, /src\.video_0 ! queue ! videoconvert ! videoscale ! kmssink/);
  assert.match(s, /src\.audio_0 ! queue ! audioconvert ! audioresample ! alsasink$/);
  assert.match(pipelineArgs({ whepUrl: 'u', token: 't' }).join(' '), /autovideosink .* autoaudiosink$/);
  assert.match(pipelineArgs({ whepUrl: 'u', token: 't', video: 'fake', audio: 'none' }).join(' '), /fakesink sync=true .* fakesink sync=false$/);
  assert.throws(() => pipelineArgs({ whepUrl: 'u', token: 't', video: 'hdmi' }), /VIDEO_SINK must be/);
  assert.throws(() => pipelineArgs({ whepUrl: 'u', token: 't', audio: 'bluetooth' }), /AUDIO_SINK must be/);
});

test('the screen token is asked for with the screen id and key', async () => {
  let seen;
  await fetchScreenToken('https://signage.example.com', 'lobby', 'K', async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response('{"token":"T","whepUrl":"W"}');
  });
  assert.deepEqual(seen, ['https://signage.example.com/api/screen-token', 'Bearer K', '{"screen":"lobby"}']);
});

function fakeSpawn(runs, firstExit) {
  return () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    if (runs.length === 1 && firstExit) setImmediate(() => { child.stderr.emit('data', firstExit); child.emit('exit', 1, null); });
    return child;
  };
}

test('the player starts again with a fresh token after the pipeline stops', async () => {
  const runs = [];
  let n = 0;
  const job = new Player({ getToken: async () => ({ token: `T${++n}` }), buildArgs: () => [], spawn: fakeSpawn(runs, 'ERROR: from element /GstPipeline:pipeline0/GstWhepClientSrc:src: Internal data stream error.\n'), log: () => {} });
  job.backoff = 1;
  const done = job.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 2);
  job.stop();
  await done;
});

test('a screen the server does not know waits the longest before asking again', async () => {
  const logs = [];
  const job = new Player({ getToken: async () => { throw new Error('screen token: HTTP 401 {}'); }, buildArgs: () => [], spawn: fakeSpawn([]), log: (m) => logs.push(m), maxBackoffMs: 5 });
  const done = job.run();
  while (!logs.length) await new Promise((r) => setTimeout(r, 1));
  assert.equal(job.backoff, 5);
  job.stop();
  await done;
});
