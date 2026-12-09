import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, request, standInRest, VIEWER } from './helpers';
import type { MemoryKv } from '../lib/kv';
import { callerOf } from '../lib/show';
import { GET as me } from '../app/api/me/route';
import { POST as token } from '../app/api/token/route';
import { POST as callIn } from '../app/api/call-in/route';
import { POST as hangUp } from '../app/api/hang-up/route';
import { POST as signIn } from '../app/api/host/route';
import { POST as hostToken } from '../app/api/host/token/route';
import { GET as lineup } from '../app/api/host/lineup/route';
import { POST as onAir } from '../app/api/host/on-air/route';
import { POST as dropRoute } from '../app/api/host/drop/route';
import { POST as mic } from '../app/api/host/mic/route';
import { GET as healthz } from '../app/healthz/route';

let kv: MemoryKv;
let calls: unknown[][];
beforeEach(() => {
  kv = freshKv();
  calls = standInRest();
});

const claims = async (res: Response) => decodeToken(((await res.json()) as { token: string }).token).claims;

async function queue(viewer: string, name = 'Ana', topic = 'my garden') {
  return callIn(request('/api/call-in', { viewer, body: { name, topic } }));
}

test('a new visitor gets a viewer cookie, and a watch-only token', async () => {
  const res = await me(request('/api/me', { method: 'GET' }));
  const cookie = res.headers.get('set-cookie') ?? '';
  assert.match(cookie, /^call-in-show-viewer=v-[0-9a-f-]{36};/);
  assert.equal((await res.json()).state, 'none');

  assert.equal((await token(request('/api/token'))).status, 401);
  const c = await claims(await token(request('/api/token', { viewer: VIEWER })));
  assert.equal(c.room, 'test-show');
  assert.equal(c.sub, VIEWER);
  assert.equal(c.grants?.publish, false);
  assert.deepEqual(c.grants?.sources, []);
});

test('calling in checks the fields and puts the caller in line once', async () => {
  assert.equal((await callIn(request('/api/call-in', { viewer: VIEWER, body: { name: 'Ana' } }))).status, 400);
  assert.equal((await queue(VIEWER)).status, 200);
  assert.equal((await queue(VIEWER)).status, 409);
  const other = VIEWER.replace(/1/g, '2');
  await queue(other, 'Ben', 'cats');
  const res = await me(request('/api/me', { viewer: other, method: 'GET' }));
  assert.equal((await res.json()).position, 2);
});

test('only the host sees the line and gets the host token', async () => {
  assert.equal((await lineup(request('/api/host/lineup', { method: 'GET' }))).status, 401);
  assert.equal((await hostToken(request('/api/host/token'))).status, 401);
  await queue(VIEWER);
  const res = await lineup(request('/api/host/lineup', { method: 'GET', host: true }));
  assert.equal((await res.json()).waiting[0].name, 'Ana');
  const c = await claims(await hostToken(request('/api/host/token', { host: true })));
  assert.equal(c.sub, 'host');
  assert.deepEqual(c.grants?.sources, ['camera', 'microphone']);
});

test('the host signs in with the passcode', async () => {
  assert.equal((await signIn(request('/api/host', { body: { passcode: 'wrong' } }))).status, 403);
  const ok = await signIn(request('/api/host', { body: { passcode: 'correct-horse-battery' } }));
  assert.match(ok.headers.get('set-cookie') ?? '', /^call-in-show-host=\d+\./);
});

test('put on air: a new identity that can publish, and a cue to the viewer only', async () => {
  await queue(VIEWER);
  assert.equal((await onAir(request('/api/host/on-air', { body: { id: VIEWER } }))).status, 401);
  assert.equal((await onAir(request('/api/host/on-air', { host: true, body: { id: VIEWER } }))).status, 200);
  assert.deepEqual(calls, [['sendMessage', 'test-show', { topic: 'cue', payload: '{"onAir":true}', to: [VIEWER] }]]);

  const caller = await callerOf(kv, VIEWER);
  assert.equal(caller?.state, 'onair');
  const c = await claims(await token(request('/api/token', { viewer: VIEWER })));
  assert.equal(c.sub, caller?.airIdentity);
  assert.ok(c.sub?.startsWith(`${VIEWER}.air-`));
  assert.equal(c.grants?.publish, true);
  assert.deepEqual(c.grants?.sources, ['camera', 'microphone']);
  assert.equal(c.name, 'Ana, on my garden');
});

test('one caller on air at a time', async () => {
  const other = VIEWER.replace(/1/g, '3');
  await queue(VIEWER);
  await queue(other, 'Cleo', 'travel');
  await onAir(request('/api/host/on-air', { host: true, body: { id: VIEWER } }));
  assert.equal((await onAir(request('/api/host/on-air', { host: true, body: { id: other } }))).status, 409);
  assert.equal((await onAir(request('/api/host/on-air', { host: true, body: { id: 'v-nobody' } }))).status, 404);
});

test('a cue to a viewer who is not in the room does not fail the request', async () => {
  await queue(VIEWER);
  calls = standInRest({ code: 'not_found' });
  assert.equal((await onAir(request('/api/host/on-air', { host: true, body: { id: VIEWER } }))).status, 200);
  assert.equal((await callerOf(kv, VIEWER))?.state, 'onair');
});

test('drop removes the on-air identity with a ban, and the next token is watch only', async () => {
  await queue(VIEWER);
  await onAir(request('/api/host/on-air', { host: true, body: { id: VIEWER } }));
  const air = (await callerOf(kv, VIEWER))!.airIdentity;
  assert.equal((await dropRoute(request('/api/host/drop', { host: true, body: { id: VIEWER } }))).status, 200);
  assert.deepEqual(calls.at(-1), ['remove', 'test-show', air, { ban: true }]);
  const c = await claims(await token(request('/api/token', { viewer: VIEWER })));
  assert.equal(c.sub, VIEWER);
  assert.equal(c.grants?.publish, false);
  assert.equal((await dropRoute(request('/api/host/drop', { host: true, body: { id: VIEWER } }))).status, 404);
});

test('a caller in line who hangs up leaves the line without a REST call', async () => {
  await queue(VIEWER);
  assert.deepEqual(await (await hangUp(request('/api/hang-up', { viewer: VIEWER }))).json(), { dropped: true });
  assert.deepEqual(calls, []);
  const res = await lineup(request('/api/host/lineup', { method: 'GET', host: true }));
  assert.deepEqual((await res.json()).waiting, []);
});

test('cut microphone mutes the on-air identity from the server', async () => {
  await queue(VIEWER);
  assert.equal((await mic(request('/api/host/mic', { host: true, body: { id: VIEWER, muted: true } }))).status, 404);
  await onAir(request('/api/host/on-air', { host: true, body: { id: VIEWER } }));
  const air = (await callerOf(kv, VIEWER))!.airIdentity;
  assert.equal((await mic(request('/api/host/mic', { host: true, body: { id: VIEWER, muted: true } }))).status, 200);
  assert.deepEqual(calls.at(-1), ['mute', 'test-show', air, { muted: true, sources: ['microphone'] }]);
  assert.equal((await callerOf(kv, VIEWER))?.micCut, true);
});

test('GET /healthz answers without settings', async () => {
  assert.equal((await healthz()).status, 200);
});
