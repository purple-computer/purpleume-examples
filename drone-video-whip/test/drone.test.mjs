import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, PILOT_GRANTS, RELAY_GRANTS, TEAM_GRANTS, WHIP_URL } from '../app.mjs';
import { fetchRelayToken, ffmpegArgs, inputArgs, Relay } from '../relay.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const RELAY = 'relay key 0123456789';
const TEAM = 'team passcode 1234';
const PILOT = 'pilot passcode 5678';

let server;
let base;
before(async () => {
  const handler = createHandler({ signer, apiSecret: SECRET, room: 'mission-1', aircraft: 'drone-alpha', relayKey: RELAY, teamPasscode: TEAM, pilotPasscode: PILOT });
  server = createServer(handler).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (path, body, bearer) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the two pages answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Drone feed/);
  assert.match(await (await fetch(`${base}/pilot`)).text(), /Pilot/);
});

test('the relay gets a camera-only token named after the aircraft, with its key only', async () => {
  assert.equal((await call('/api/relay-token')).status, 401);
  assert.equal((await call('/api/relay-token', {}, TEAM)).status, 401);
  const { token, whipUrl } = await (await call('/api/relay-token', {}, RELAY)).json();
  assert.equal(whipUrl, WHIP_URL);
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'mission-1');
  assert.equal(claims.sub, 'drone-alpha');
  assert.deepEqual(claims.grants, RELAY_GRANTS);
});

test('the team talks but has no camera and sends no messages; the pilot sends flight notes', async () => {
  assert.equal((await call('/api/team-token', { name: 'Ada', passcode: PILOT })).status, 401);
  const team = await (await call('/api/team-token', { name: 'Ada', passcode: TEAM })).json();
  const t = decodeToken(team.token).claims;
  assert.deepEqual(t.grants, TEAM_GRANTS);
  assert.match(t.sub, /^team-[0-9a-f]{12}$/);
  assert.equal(team.aircraft, 'drone-alpha');
  assert.equal(decodeToken((await (await call('/api/team-token', { name: 'Ada', passcode: TEAM, seat: team.seat })).json()).token).claims.sub, t.sub);
  assert.equal((await call('/api/pilot-token', { passcode: TEAM })).status, 401);
  const p = decodeToken((await (await call('/api/pilot-token', { passcode: PILOT })).json()).token).claims;
  assert.equal(p.sub, 'pilot');
  assert.deepEqual(p.grants, PILOT_GRANTS);
  // Every token of the room has the same room class (maxResolution absent: 720p).
  assert.equal(p.maxResolution, undefined);
  assert.equal(t.maxResolution, undefined);
});

test('the drone feed can arrive as MPEG-TS over UDP or as RTMP', () => {
  const udp = inputArgs('udp://0.0.0.0:5600').join(' ');
  assert.match(udp, /-f mpegts -i udp:\/\/0\.0\.0\.0:5600\?timeout=5000000/);
  assert.deepEqual(inputArgs('rtmp://0.0.0.0:1935/live/drone'), ['-listen', '1', '-i', 'rtmp://0.0.0.0:1935/live/drone']);
  assert.throws(() => inputArgs('http://x'), /DRONE_INPUT/);
});

test('FFmpeg re-encodes with a keyframe every second at a constant bitrate and drops the sound', () => {
  const a = ffmpegArgs({ input: 'udp://0.0.0.0:5600', bitrate: '2000k', token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /-map 0:v:0 -an/);
  assert.match(s, /-c:v libx264 -profile:v baseline/);
  assert.match(s, /-bf 0 -g 30/);
  assert.match(s, /-b:v 2000k -maxrate 2000k -bufsize 2000k/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
});

test('the relay token is asked for with the relay key', async () => {
  let seen;
  await fetchRelayToken('https://ops.example.com', 'K', async (url, init) => {
    seen = [String(url), init.headers.authorization];
    return new Response('{"token":"T","whipUrl":"w"}');
  });
  assert.deepEqual(seen, ['https://ops.example.com/api/relay-token', 'Bearer K']);
});

test('the relay waits for the feed quietly and starts again with a fresh token after it ends', async () => {
  const runs = [];
  const outputs = ['udp://0.0.0.0:5600?timeout=5000000: Connection timed out\nError opening input file\n', 'udp://...: Connection timed out\nError opening input file\n', ''];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    const out = outputs[runs.length];
    runs.push(child);
    if (out !== undefined) setImmediate(() => { if (out) child.stderr.emit('data', out); child.emit('exit', out ? 1 : 0, null); });
    return child;
  };
  const logs = [];
  let n = 0;
  const relay = new Relay({ getToken: async () => ({ token: `T${++n}`, whipUrl: WHIP_URL }), buildArgs: () => [], spawn, log: (l) => logs.push(l), retryMs: 1 });
  const done = relay.run();
  while (runs.length < 4) await new Promise((r) => setTimeout(r, 2));
  relay.stop();
  await done;
  assert.equal(n, 4);
  assert.deepEqual(logs, ['waiting for the drone feed', 'feed ended (ffmpeg exited with 0)']);
});
