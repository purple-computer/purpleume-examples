import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { cookieOf, request, withCookie } from './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { GET as matchRoute } from '../app/api/match/route';
import { POST as token } from '../app/api/token/route';
import { GET as whoAmI, POST as signIn } from '../app/api/crew/sign-in/route';
import { POST as onAir } from '../app/api/producer/match/route';
import { POST as whip } from '../app/api/producer/whip/route';
import { POST as cue } from '../app/api/producer/cue/route';
import { POST as mute } from '../app/api/producer/mute/route';

process.env.CREW_PASSCODE = 'crew passcode for tests';

let calls: unknown[][] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  calls = [];
  setRest({
    rooms: {
      close: async (...a: unknown[]) => void calls.push(['close', ...a]),
      sendMessage: async (...a: unknown[]) => void calls.push(['sendMessage', ...a]),
    },
    participants: { mute: async (...a: unknown[]) => void calls.push(['mute', ...a]) },
  } as unknown as Rest);
});

async function crew(as: string): Promise<string> {
  const res = await signIn(request('/x', null, { passcode: 'crew passcode for tests', as }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function putOnAir(producer: string, name: string): Promise<string> {
  const res = await onAir(withCookie('/x', producer, { name }));
  assert.equal(res.status, 200);
  return (await res.json()).match.room;
}
const claims = async (res: Response) => decodeToken((await res.json()).token).claims;

test('casters publish, the producer and viewers only watch, OBS gets a long publish-only token', async () => {
  const producer = await crew('producer');
  assert.equal((await token(request('/x', null))).status, 409); // nothing on air
  const room = await putOnAir(producer, 'Semifinal 1: Aurora vs Basalt');
  assert.match(room, /^match-semifinal-1-aurora-vs-basalt-[0-9a-f]{8}$/);
  assert.deepEqual(await (await matchRoute()).json(), { match: { name: 'Semifinal 1: Aurora vs Basalt', room } });

  const c1 = await claims(await token(withCookie('/x', await crew('caster-1'))));
  assert.equal(c1.room, room);
  assert.equal(c1.sub, 'caster-1');
  assert.deepEqual(c1.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  const p = await claims(await token(withCookie('/x', producer)));
  assert.equal(p.sub, 'producer');
  assert.deepEqual(p.grants, { publish: false, subscribe: true, sources: [], message: false });

  // A viewer without a cookie gets one, and keeps the same identity with it.
  const first = await token(request('/x', null));
  const viewer = cookieOf(first);
  const v = decodeToken((await first.json()).token).claims;
  assert.match(v.sub, /^viewer-[0-9a-f-]{36}$/);
  assert.deepEqual(v.grants, { publish: false, subscribe: true, sources: [], message: false });
  assert.equal((await claims(await token(withCookie('/x', viewer)))).sub, v.sub);

  const w = await (await whip(withCookie('/x', producer))).json();
  assert.equal(w.server, 'https://global.rtc.purpleume.com/whip');
  const f = decodeToken(w.token).claims;
  assert.equal(f.sub, 'feed');
  assert.equal(f.room, room);
  assert.equal(f.exp - f.iat, 4 * 3600);
  assert.deepEqual(f.grants, { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false });
});

test('switching matches makes a new room and closes the previous one', async () => {
  const producer = await crew('producer');
  const first = await putOnAir(producer, 'Quarterfinal');
  const second = await putOnAir(producer, 'Semifinal');
  assert.notEqual(first, second);
  assert.deepEqual(calls, [['close', first]]);
  assert.equal((await claims(await token(withCookie('/x', await crew('caster-2'))))).room, second);
});

test('cues go from the server to the casters only; the producer mutes and unmutes a microphone', async () => {
  const producer = await crew('producer');
  const room = await putOnAir(producer, 'Final');
  assert.equal((await cue(withCookie('/x', producer, { text: 'Break in 30 seconds' }))).status, 200);
  assert.equal((await mute(withCookie('/x', producer, { caster: 'caster-2', muted: true }))).status, 200);
  assert.equal((await mute(withCookie('/x', producer, { caster: 'caster-2', muted: false }))).status, 200);
  assert.deepEqual(calls, [
    ['sendMessage', room, { topic: 'cue', payload: 'Break in 30 seconds', to: ['caster-1', 'caster-2'] }],
    ['mute', room, 'caster-2', { muted: true, sources: ['microphone'] }],
    ['mute', room, 'caster-2', { muted: false, sources: ['microphone'] }],
  ]);
  assert.equal((await mute(withCookie('/x', producer, { caster: 'viewer-1', muted: true }))).status, 400);

  // Nobody of them in the room.
  const missing = async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'not in the room' }); };
  setRest({ rooms: { sendMessage: missing }, participants: { mute: missing } } as unknown as Rest);
  assert.equal((await cue(withCookie('/x', producer, { text: 'Replay coming' }))).status, 409);
  assert.equal((await mute(withCookie('/x', producer, { caster: 'caster-1', muted: true }))).status, 409);
});

test('producer routes need the producer; casters and viewers are refused', async () => {
  const producer = await crew('producer');
  await putOnAir(producer, 'Final');
  const caster = await crew('caster-1');
  for (const route of [onAir, whip, cue, mute]) {
    assert.equal((await route(withCookie('/x', caster, { name: 'x', text: 'x', caster: 'caster-2', muted: true }))).status, 403);
    assert.equal((await route(request('/x', null, {}))).status, 403);
  }
  assert.equal((await signIn(request('/x', null, { passcode: 'nope', as: 'producer' }))).status, 403);
  assert.equal((await signIn(request('/x', null, { passcode: 'crew passcode for tests', as: 'feed' }))).status, 400);
  assert.deepEqual(await (await whoAmI(withCookie('/x', caster, undefined, 'GET'))).json(), { as: 'caster-1' });
  const forged = `esports-casting=${Buffer.from(JSON.stringify({ role: 'crew', as: 'producer', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await whip(withCookie('/x', forged))).status, 403);
});
