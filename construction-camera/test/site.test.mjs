import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken, signWebhook } from '@purpleume/server';

import { CAMERA_GRANTS, createHandler, ROLE_GRANTS, WHIP_URL } from '../app.mjs';
import { CameraStream, fetchCameraToken, ffmpegArgs, parseCameras } from '../gateway.mjs';

// Made-up secrets in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const WEBHOOK_SECRET = 'whsec_dGVzdCB3ZWJob29rIHNlY3JldCAwMTIzNDU2Nzg5';
const signer = new AccessToken({ apiSecret: SECRET });
const GATEWAY = 'gateway key 0123456789';
const passcodes = { inspector: 'inspector code 111', lead: 'site lead code 222', client: 'client code 333333' };

let server;
let base;
before(async () => {
  const handler = createHandler({ signer, apiSecret: SECRET, webhookSecret: WEBHOOK_SECRET, room: 'site-riverside', cameras: ['crane-north', 'gate'], gatewayKey: GATEWAY, passcodes });
  server = createServer(handler).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (path, body, bearer) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Site inspection/);
});

test('the gateway gets a camera-only token for a listed camera', async () => {
  assert.equal((await call('/api/camera-token', { camera: 'gate' })).status, 401);
  assert.equal((await call('/api/camera-token', { camera: 'gate' }, passcodes.inspector)).status, 401);
  assert.equal((await call('/api/camera-token', { camera: 'office' }, GATEWAY)).status, 403);
  const { token, whipUrl } = await (await call('/api/camera-token', { camera: 'crane-north' }, GATEWAY)).json();
  assert.equal(whipUrl, WHIP_URL);
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'site-riverside');
  assert.equal(claims.sub, 'cam-crane-north');
  assert.equal(claims.name, 'crane-north');
  assert.deepEqual(claims.grants, CAMERA_GRANTS);
});

test('each role gets its grants with its own passcode only', async () => {
  for (const role of ['inspector', 'lead', 'client']) {
    const other = role === 'client' ? passcodes.inspector : passcodes.client;
    assert.equal((await call('/api/token', { role, name: 'Ada', passcode: other })).status, 401, role);
    const data = await (await call('/api/token', { role, name: 'Ada', passcode: passcodes[role] })).json();
    const { claims } = decodeToken(data.token);
    assert.deepEqual(claims.grants, ROLE_GRANTS[role]);
    assert.match(claims.sub, new RegExp(`^${role}-[0-9a-f]{12}$`));
    assert.deepEqual(data.cameras, ['cam-crane-north', 'cam-gate']);
    // The seat keeps the identity, but only for the same role.
    const again = await (await call('/api/token', { role, name: 'Ada', passcode: passcodes[role], seat: data.seat })).json();
    assert.equal(decodeToken(again.token).claims.sub, claims.sub);
  }
  assert.equal(ROLE_GRANTS.client.publish, false);
  assert.equal((await call('/api/token', { role: 'admin', name: 'Ada', passcode: 'x' })).status, 400);
  const lead = await (await call('/api/token', { role: 'lead', name: 'Ada', passcode: passcodes.lead })).json();
  assert.equal((await call('/api/token', { role: 'inspector', name: 'Ada', passcode: passcodes.inspector, seat: lead.seat })).status, 400);
});

const deliver = (event, secret = WEBHOOK_SECRET) => {
  const raw = JSON.stringify(event);
  return fetch(`${base}/webhooks/purpleume`, { method: 'POST', headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(raw, secret, new Date()) }, body: raw });
};
const joined = (id, room = 'site-riverside') => ({
  id, type: 'participant.joined', created: Math.floor(Date.now() / 1000), region: 'global', project: 'prj_1', apiVersion: '2026-01-01',
  data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'inspector-0123456789ab', name: 'Ada' } },
});

test('signed joins go into the inspection log once; bad signatures and other rooms do not', async () => {
  assert.equal((await deliver(joined('evt_1'), 'whsec_d3Jvbmcgc2VjcmV0IGZvciB0ZXN0cyAwMTIzNDU2')).status, 400);
  assert.equal((await deliver(joined('evt_1'))).status, 200);
  assert.equal((await deliver(joined('evt_1'))).status, 200); // a retry
  assert.equal((await deliver(joined('evt_2', 'other-site'))).status, 200);
  assert.equal((await fetch(`${base}/api/log`, { headers: { authorization: `Bearer ${passcodes.client}` } })).status, 401);
  const { log } = await (await fetch(`${base}/api/log`, { headers: { authorization: `Bearer ${passcodes.inspector}` } })).json();
  assert.equal(log.length, 1);
  assert.equal(log[0].kind, 'joined');
  assert.equal(log[0].name, 'Ada');
});

test('inspectors add notes to the log', async () => {
  assert.equal((await call('/api/notes', { text: 'Scaffold B missing toe boards', name: 'Ada' }, passcodes.lead)).status, 401);
  assert.equal((await call('/api/notes', { text: ' ' }, passcodes.inspector)).status, 400);
  assert.equal((await call('/api/notes', { text: 'Scaffold B missing toe boards', name: 'Ada' }, passcodes.inspector)).status, 200);
  const { log } = await (await fetch(`${base}/api/log`, { headers: { authorization: `Bearer ${passcodes.inspector}` } })).json();
  assert.equal(log.at(-1).text, 'Scaffold B missing toe boards');
});

test('cameras.json is checked', () => {
  assert.equal(parseCameras('[{"name":"gate","url":"rtsp://10.0.0.2/s1"}]').length, 1);
  assert.throws(() => parseCameras('[]'), /a list/);
  assert.throws(() => parseCameras('[{"name":"Gate 1","url":"rtsp://x"}]'), /bad name/);
  assert.throws(() => parseCameras('[{"name":"gate","url":"http://x"}]'), /rtsp/);
  assert.throws(() => parseCameras('[{"name":"gate","url":"rtsp://a"},{"name":"gate","url":"rtsp://b"}]'), /unique/);
});

test('FFmpeg reads RTSP over TCP, re-encodes to baseline and drops the sound', () => {
  const a = ffmpegArgs({ url: 'rtsp://10.0.0.2/s1', token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /-rtsp_transport tcp .* -i rtsp:\/\/10\.0\.0\.2\/s1/);
  assert.match(s, /-map 0:v:0 -an/);
  assert.match(s, /-c:v libx264 -profile:v baseline/);
  assert.match(s, /-bf 0 -g 30/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
  assert.ok(!a.includes('-c:a'));
});

test('the camera token is asked for with the gateway key and the camera name', async () => {
  let seen;
  const fake = async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response(JSON.stringify({ token: 'T', whipUrl: WHIP_URL }));
  };
  await fetchCameraToken('https://site.example.com', 'K', 'gate', fake);
  assert.deepEqual(seen, ['https://site.example.com/api/camera-token', 'Bearer K', '{"camera":"gate"}']);
});

test('a camera stream retries a WHIP session that did not come up, with a fresh token', async () => {
  const runs = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    if (runs.length === 1) setImmediate(() => { child.stderr.emit('data', 'Could not write header: Protocol tcp is not supported by RTC\n'); child.emit('exit', 1, null); });
    return child;
  };
  let n = 0;
  const stream = new CameraStream({ name: 'gate', getToken: async () => ({ token: `T${++n}`, whipUrl: WHIP_URL }), buildArgs: () => [], spawn, log: () => {}, quickRetryMs: 1 });
  const done = stream.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 2);
  stream.stop();
  await done;
});
