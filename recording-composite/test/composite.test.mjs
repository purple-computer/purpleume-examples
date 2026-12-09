import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { signWebhook } from '@purpleume/server';

import { createHandler, Jobs, namesFromEvents, roomDir } from '../app.mjs';
import { cleanLabel, compose, durationFromPacketTimes, ffmpegArgs, grid, packetTimesArgs, parseRecordingName, plan } from '../compose.mjs';

// A made-up signing secret: these tests never call purpleUMe.
const WHSEC = 'whsec_dGVzdCB3ZWJob29rIHNlY3JldCAwMTIzNDU2Nzg5';
const ADMIN = 'admin passcode 123';

// The files of one room as go-recorder names them: Ada from 0 s, Ken from 8.5 s.
const FILES = [
  { file: '008826-ada-microphone-audio.mkv', durationMs: 24_700 },
  { file: '009895-ada-camera-video.mkv', durationMs: 23_600 },
  { file: '017374-ken-camera-video.mkv', durationMs: 10_200 },
  { file: '017854-ken-microphone-audio.mkv', durationMs: 9_700 },
  { file: '020000-ken-screen-video.mkv', durationMs: 5_000 },
  { file: 'names.json', durationMs: 0 },
];

let dir;
let base;
let server;
const added = [];
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'composite-'));
  const jobs = { list: [], add: (room) => { added.push(room); return roomDir(dir, room.name) ? { room: room.name } : null; } };
  server = createServer(createHandler({ jobs, webhookSecret: WHSEC, adminPasscode: ADMIN })).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const event = (type, room, id = `evt_${Math.random()}`) => JSON.stringify({ id, type, created: Math.floor(Date.now() / 1000), data: { room } });
const deliver = (raw, signature = signWebhook(raw, WHSEC, new Date())) =>
  fetch(`${base}/webhooks/purpleume`, { method: 'POST', headers: { 'content-type': 'application/json', 'purpleume-signature': signature }, body: raw });

test('healthz answers', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('go-recorder file names are read, other files skipped', () => {
  assert.deepEqual(parseRecordingName('017374-ken-camera-video.mkv'), { file: '017374-ken-camera-video.mkv', startMs: 17374, identity: 'ken', source: 'camera', kind: 'video' });
  assert.equal(parseRecordingName('009895-a-b-c-screen-video.mkv').identity, 'a-b-c');
  assert.equal(parseRecordingName('names.json'), null);
  assert.equal(parseRecordingName('composite.mp4'), null);
});

test('labels keep letters, digits and spaces only', () => {
  assert.equal(cleanLabel("Ada Lovelace"), 'Ada Lovelace');
  assert.equal(cleanLabel("x':fontfile=/etc/passwd,[a]"), 'xfontfileetcpasswda');
  assert.equal(cleanLabel('  山田  太郎 '), '山田 太郎');
  assert.equal(cleanLabel('%%%'), 'Guest');
  assert.equal(cleanLabel('a'.repeat(80)).length, 40);
});

test('the grid grows square', () => {
  assert.deepEqual(grid(1), { cols: 1, rows: 1 });
  assert.deepEqual(grid(2), { cols: 2, rows: 1 });
  assert.deepEqual(grid(3), { cols: 2, rows: 2 });
  assert.deepEqual(grid(5), { cols: 3, rows: 2 });
});

test('plan places each file at its start, a screen share in a tile of its own', () => {
  const p = plan(FILES, { ada: 'Ada Lovelace', ken: 'Ken Thompson' });
  assert.equal(p.totalMs, 24_700);
  assert.deepEqual(p.tiles.map((t) => t.label), ['Ada Lovelace', 'Ken Thompson', 'Ken Thompson (screen)']);
  assert.deepEqual(p.tiles.map((t) => t.videos.map((v) => v.offsetMs)), [[1_069], [8_548], [11_174]]);
  assert.deepEqual(p.audios.map((a) => a.offsetMs), [0, 9_028]);
  assert.equal(plan(FILES).tiles[0].label, 'ada');
  assert.throws(() => plan([{ file: 'names.json', durationMs: 0 }]), /no recordings/);
});

test('ffmpegArgs: tiles padded to their start, xstack, mixed audio, MP4 that starts at once', () => {
  const p = plan(FILES, { ada: 'Ada' });
  const args = ffmpegArgs(p, 'out.mp4');
  const graph = args[args.indexOf('-filter_complex') + 1];
  // Every video input keeps one filter chain through resolution changes.
  assert.equal(args.filter((a) => a === '-reinit_filter').length, 3);
  assert.equal(args.filter((a) => a === '-i').length, 5);
  assert.match(graph, /tpad=start_duration=1\.069/);
  assert.match(graph, /tpad=start_duration=8\.548/);
  assert.match(graph, /overlay=eof_action=pass/);
  assert.match(graph, /xstack=inputs=3:layout=0_0\|640_0\|0_360/);
  assert.match(graph, /adelay=9028:all=1/);
  assert.match(graph, /amix=inputs=2:duration=longest:normalize=0/);
  assert.match(graph, /drawtext=text='Ada'/);
  assert.match(graph, /trim=duration=24\.700/);
  assert.deepEqual(args.slice(-3), ['-movflags', '+faststart', 'out.mp4']);
  assert.ok(args.includes('[aout]'));

  const single = ffmpegArgs(plan([FILES[1]]), 'one.mp4');
  assert.match(single[single.indexOf('-filter_complex') + 1], /\[t0\]null\[vout\]/);
  assert.ok(!single.includes('[aout]'));
});

test('length from packet times: files written live carry no duration', () => {
  assert.deepEqual(packetTimesArgs('a.mkv').slice(-5), ['-show_entries', 'packet=pts_time', '-of', 'csv=p=0', 'a.mkv']);
  assert.equal(durationFromPacketTimes('9.895000\n9.930000\n33.500000\n33.454000\n'), 23_605);
  assert.equal(durationFromPacketTimes('9.8\n'), 0);
  assert.equal(durationFromPacketTimes(''), 0);
});

test('compose probes each file, then runs FFmpeg with the folder in the paths', async () => {
  for (const f of FILES) await writeFile(join(dir, f.file), '');
  const lengths = Object.fromEntries(FILES.map((f) => [join(dir, f.file), f.durationMs]));
  let seen;
  const spawn = (cmd, args) => {
    seen = { cmd, args };
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => child.emit('exit', 0));
    return child;
  };
  const result = await compose({ dir, out: join(dir, 'composite.mp4'), ffmpeg: '/opt/ffmpeg', probe: async (f) => lengths[f], spawn });
  assert.deepEqual(result, { out: join(dir, 'composite.mp4'), tiles: 3, audios: 2, seconds: 24.7 });
  assert.equal(seen.cmd, '/opt/ffmpeg');
  assert.ok(seen.args.includes(join(dir, '009895-ada-camera-video.mkv')));

  const failing = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => { child.stderr.emit('data', 'Invalid data found\n'); child.emit('exit', 1); });
    return child;
  };
  await assert.rejects(compose({ dir, out: join(dir, 'x.mp4'), probe: async (f) => lengths[f], spawn: failing }), /exited with 1: Invalid data found/);
});

test('roomDir stays inside the recordings folder', () => {
  assert.equal(roomDir(dir, 'standup'), join(dir, 'standup'));
  for (const bad of ['..', '.', '../etc', 'a/b', 'a\\b', '', undefined]) assert.equal(roomDir(dir, bad), null, String(bad));
});

test('room.finished with a valid signature queues the room; others are ignored', async () => {
  added.length = 0;
  assert.equal((await deliver(event('room.finished', { name: 'standup', sid: 'RM_1' }), 't=1,v1=00')).status, 400);
  const raw = event('room.finished', { name: 'standup', sid: 'RM_1' }, 'evt_once');
  assert.deepEqual(await (await deliver(raw)).json(), { queued: 'standup' });
  assert.deepEqual(await (await deliver(raw)).json(), { duplicate: true });
  assert.deepEqual(await (await deliver(event('participant.joined', { name: 'standup' }))).json(), { ignored: 'participant.joined' });
  assert.deepEqual(added, [{ name: 'standup', sid: 'RM_1' }]);
});

test('staff endpoints ask for ADMIN_PASSCODE', async () => {
  assert.equal((await fetch(`${base}/api/jobs`)).status, 401);
  assert.equal((await fetch(`${base}/api/jobs`, { headers: { authorization: 'Bearer wrong passcode' } })).status, 401);
  const ok = await fetch(`${base}/api/jobs`, { headers: { authorization: `Bearer ${ADMIN}` } });
  assert.deepEqual(await ok.json(), { jobs: [] });
  const post = (body) => fetch(`${base}/api/compose`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN}` }, body });
  assert.equal((await post(JSON.stringify({ room: 'standup' }))).status, 200);
  assert.equal((await post(JSON.stringify({ room: '../etc' }))).status, 400);
  assert.equal((await post('{')).status, 400);
});

test('names come from participant.joined events of that room session only', async () => {
  const events = [
    { data: { room: { name: 'standup', sid: 'RM_1' }, participant: { identity: 'ada', name: 'Ada' } } },
    { data: { room: { name: 'standup', sid: 'RM_0' }, participant: { identity: 'old', name: 'Earlier session' } } },
    { data: { room: { name: 'other', sid: 'RM_2' }, participant: { identity: 'bob', name: 'Bob' } } },
    { data: { room: { name: 'standup', sid: 'RM_1' }, participant: { identity: 'ken' } } },
  ];
  let asked;
  const client = { events: { async *listAll(q) { asked = q; yield* events; } } };
  assert.deepEqual(await namesFromEvents(client, { name: 'standup', sid: 'RM_1' }), { ada: 'Ada' });
  assert.equal(asked.type, 'participant.joined');
  assert.deepEqual(await namesFromEvents(client, { name: 'standup' }), { ada: 'Ada', old: 'Earlier session' });
});

test('a job writes names.json, composes, and records the result in composite.json', async () => {
  await rm(join(dir, 'standup'), { recursive: true, force: true });
  await mkdir(join(dir, 'standup'));
  const logs = [];
  const calls = [];
  const jobs = new Jobs({
    recordingsDir: dir,
    settleMs: 0,
    log: (l) => logs.push(l),
    names: async () => { throw new Error('offline'); },
    compose: async (o) => { calls.push(o); return { tiles: 2, seconds: 30 }; },
  });
  assert.equal(jobs.add({ name: '../x' }), null);
  const job = jobs.add({ name: 'standup', sid: 'RM_1' });
  assert.equal(jobs.add({ name: 'standup', sid: 'RM_1' }), job);
  await jobs.chain;
  assert.equal(job.state, 'done');
  assert.equal(calls[0].out, join(dir, 'standup', 'composite.mp4'));
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'standup', 'names.json'), 'utf8')), {});
  assert.equal(JSON.parse(await readFile(join(dir, 'standup', 'composite.json'), 'utf8')).state, 'done');
  assert.match(logs[0], /names not read \(offline\)/);
});
