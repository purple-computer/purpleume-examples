import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { cookie, params, request } from './helpers';
import { canJoin, canSpeak, channelById, visibleChannels } from '../lib/channels';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, memberOf } from '../lib/session';
import { POST as signIn } from '../app/api/session/route';
import { GET as list } from '../app/api/channels/route';
import { POST as token } from '../app/api/channels/[id]/token/route';
import { POST as moderate } from '../app/api/channels/[id]/moderate/route';

test('channel rules: who joins and who speaks', () => {
  const stage = channelById('stage')!;
  assert.ok(canJoin('member', stage) && !canSpeak('member', stage));
  assert.ok(canSpeak('moderator', stage));
  assert.ok(!canJoin('member', channelById('mods')!));
  assert.deepEqual(visibleChannels('member').map((c) => c.id), ['general', 'help', 'stage']);
  assert.equal(visibleChannels('moderator').length, 4);
});

test('sign-in: a name makes a member, the passcode a moderator; the server picks the identity', async () => {
  assert.equal((await signIn(request('/api/session', null, { name: ' ' }))).status, 400);
  assert.equal((await signIn(request('/api/session', null, { name: 'Ann', passcode: 'nope' }))).status, 403);
  const res = await signIn(request('/api/session', null, { name: 'Ann', passcode: 'moderator passcode for tests' }));
  const value = new RegExp(`${COOKIE}=([^;]+)`).exec(res.headers.get('set-cookie') ?? '')![1];
  const m = memberOf(value)!;
  assert.equal(m.role, 'moderator');
  assert.equal(m.name, 'Ann');
  assert.match(m.identity, /^m-[0-9a-f]{10}$/);
  assert.equal(memberOf(value.replace(/^./, 'x')), null);
});

test('an audio-only token with the microphone; publish only where the member may speak', async () => {
  const claims = async (c: string, id: string) => decodeToken((await (await token(request('/x', c), params(id))).json()).token).claims;
  const member = cookie('Bo', 'member');
  const g = await claims(member, 'general');
  assert.equal(g.room, 'voice-general');
  assert.equal(g.maxResolution, 'audio');
  assert.deepEqual(g.grants, { publish: true, subscribe: true, sources: ['microphone'], message: false });
  assert.equal(g.name, 'Bo');
  assert.equal((await claims(member, 'stage')).grants?.publish, false);
  assert.equal((await claims(cookie('Ann', 'moderator'), 'stage')).grants?.publish, true);
});

test('no token without sign-in, for a made-up channel, or for a channel of another role', async () => {
  assert.equal((await token(request('/x', null), params('general'))).status, 401);
  assert.equal((await token(request('/x', cookie('Bo', 'member')), params('lobby'))).status, 404);
  assert.equal((await token(request('/x', cookie('Bo', 'member')), params('mods'))).status, 403);
  assert.equal((await token(request('/x', 'community-voice=forged.value'), params('general'))).status, 401);
});

function fakeRest(calls: unknown[][]): Rest {
  return {
    participants: {
      list: async (room: string) => {
        if (room !== 'voice-general') throw new ApiError({ code: 'not_found', message: 'room not found', status: 404 });
        return {
          data: [
            { sid: 'p1', identity: 'm-1', name: 'Bo', joinedAt: '', tracks: [{ sid: 't1', kind: 'audio', source: 'microphone', muted: false }] },
            { sid: 'p2', identity: 'm-2', name: 'Cy', joinedAt: '', tracks: [] },
          ],
          nextCursor: null,
        };
      },
      mute: async (...args: unknown[]) => void calls.push(['mute', ...args]),
      remove: async (...args: unknown[]) => void calls.push(['remove', ...args]),
    } as unknown as Rest['participants'],
  };
}

test('the sidebar lists who is in each channel; an empty channel has no room', async () => {
  setRest(fakeRest([]));
  assert.equal((await list(request('/api/channels', null, undefined, 'GET'))).status, 401);
  const { channels } = await (await list(request('/api/channels', cookie('Bo', 'member'), undefined, 'GET'))).json();
  assert.deepEqual(channels.map((c: { id: string }) => c.id), ['general', 'help', 'stage']);
  assert.deepEqual(channels[0].members, [
    { identity: 'm-1', name: 'Bo', muted: false },
    { identity: 'm-2', name: 'Cy', muted: true },
  ]);
  assert.deepEqual(channels[1].members, []);
  assert.equal(channels[2].canSpeak, false);
});

test('moderators mute the microphone, remove and ban; members cannot', async () => {
  const calls: unknown[][] = [];
  setRest(fakeRest(calls));
  const mod = cookie('Ann', 'moderator');
  const send = (c: string | null, body: unknown, id = 'general') => moderate(request('/x', c, body), params(id));
  assert.equal((await send(cookie('Bo', 'member'), { identity: 'm-2', action: 'ban' })).status, 403);
  assert.equal((await send(null, { identity: 'm-2', action: 'ban' })).status, 401);
  assert.equal((await send(mod, { identity: 'm-2', action: 'explode' })).status, 400);
  assert.equal((await send(mod, { identity: '', action: 'mute' })).status, 400);
  assert.equal((await send(mod, { identity: 'm-2', action: 'mute' }, 'lobby')).status, 404);
  assert.equal(calls.length, 0);
  for (const action of ['mute', 'unmute', 'remove', 'ban']) assert.equal((await send(mod, { identity: 'm-2', action })).status, 200);
  assert.deepEqual(calls, [
    ['mute', 'voice-general', 'm-2', { muted: true, sources: ['microphone'] }],
    ['mute', 'voice-general', 'm-2', { muted: false, sources: ['microphone'] }],
    ['remove', 'voice-general', 'm-2', { ban: false }],
    ['remove', 'voice-general', 'm-2', { ban: true }],
  ]);
});
