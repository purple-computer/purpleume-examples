import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { fakeRest, freshKv, request, sam, yuki } from './helpers';
import { POST as cue } from '../app/api/cue/route';
import { POST as match } from '../app/api/match/route';
import { POST as profile } from '../app/api/profile/route';
import { POST as report } from '../app/api/report/route';
import { POST as token } from '../app/api/token/route';
import type { Session } from '../lib/matcher';
import type { MemoryKv } from '../lib/kv';

let kv: MemoryKv;
beforeEach(() => void (kv = freshKv()));

async function pair(): Promise<{ room: string; body: Record<string, unknown> }> {
  await match(request('/api/match', yuki));
  const body = await (await match(request('/api/match', sam))).json();
  return { room: body.room, body };
}

/** Moves the session's clock, as if the time had passed. */
async function shift(room: string, ms: number) {
  const s = (await kv.get<Session>(`session:${room}`))!;
  await kv.set(`session:${room}`, { ...s, startAt: s.startAt - ms, switchAt: s.switchAt - ms, endAt: s.endAt - ms });
}

test('the profile needs a name and two different languages', async () => {
  const ok = await profile(request('/api/profile', null, { name: 'Yuki', speaks: 'ja', learns: 'en' }));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie') ?? '', /^language-exchange=/);
  assert.equal((await profile(request('/api/profile', null, { name: 'Yuki', speaks: 'ja', learns: 'ja' }))).status, 400);
  assert.equal((await profile(request('/api/profile', null, { name: 'Yuki', speaks: 'xx', learns: 'en' }))).status, 400);
  assert.equal((await match(request('/api/match', null))).status, 401);
});

test('a match answers with a token for the session room and the server clock', async () => {
  const { room, body } = await pair();
  const { claims } = decodeToken(body.token as string);
  assert.equal(claims.room, room);
  assert.equal(claims.sub, 'l-sam');
  assert.equal(claims.exp - claims.iat, 600 + 120);
  assert.deepEqual(JSON.parse(claims.metadata!), { speaks: 'en', learns: 'ja' });
  assert.deepEqual(body.partner, { name: 'Yuki', speaks: 'ja', learns: 'en' });
  assert.equal((body.endAt as number) - (body.startAt as number), 600_000);
});

test('cues: refused before their time, sent once, and at the end the room is closed', async () => {
  const rest = fakeRest();
  const { room } = await pair();
  assert.equal((await cue(request('/api/cue', yuki, { kind: 'switch' }))).status, 409);
  await shift(room, 300_000);
  assert.deepEqual(await (await cue(request('/api/cue', yuki, { kind: 'switch' }))).json(), { sent: true });
  assert.deepEqual(await (await cue(request('/api/cue', sam, { kind: 'switch' }))).json(), { sent: false });
  assert.deepEqual(rest.calls, [['sendMessage', room, { topic: 'cue', payload: JSON.stringify({ kind: 'switch', language: 'ja' }) }]]);
  assert.equal((await cue(request('/api/cue', sam, { kind: 'end' }))).status, 409);
  await shift(room, 300_000);
  await cue(request('/api/cue', sam, { kind: 'end' }));
  assert.deepEqual(rest.calls.slice(1), [
    ['sendMessage', room, { topic: 'cue', payload: JSON.stringify({ kind: 'end' }) }],
    ['close', room],
  ]);
  // The session is over: no new token for it.
  assert.equal((await token(request('/api/token', yuki))).status, 404);
});

test('Report removes the partner with a ban and keeps them out of matching', async () => {
  const rest = fakeRest();
  const { room } = await pair();
  assert.equal((await report(request('/api/report', yuki))).status, 204);
  assert.deepEqual(rest.calls, [['remove', room, 'l-sam', { ban: true }]]);
  assert.equal((await match(request('/api/match', sam))).status, 403);
});

test('a room that is already closed does not fail the cue or the report', async () => {
  fakeRest('not_found');
  const { room } = await pair();
  await shift(room, 600_000);
  assert.equal((await cue(request('/api/cue', yuki, { kind: 'end' }))).status, 200);
  assert.equal((await report(request('/api/report', yuki))).status, 204);
});
