import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { hostCookie, listenerCookie, params, request } from './helpers';
import { listenerOf } from '../lib/session';
import { idOfRoom, invite, INVITE_SECONDS, isInvite, newTalkId, roomOf } from '../lib/talks';
import { POST as signIn } from '../app/api/session/route';
import { POST as enterName } from '../app/api/listener/route';
import { POST as startTalk } from '../app/api/talks/route';
import { POST as token } from '../app/api/talks/[id]/token/route';

test('talk ids name a room only when this server made them', () => {
  const id = newTalkId();
  const room = roomOf(id)!;
  assert.match(room, /^talk-[a-z0-9]{10}$/);
  assert.equal(idOfRoom(room), id);
  assert.equal(roomOf(id.replace(/-.*/, '-aaaaaaaaaaaa')), null);
  assert.equal(roomOf('../etc'), null);
  assert.equal(idOfRoom('meet-abc'), null);
});

test('invitations are for one room and one listener, and expire', () => {
  const now = Date.now();
  const inv = invite('talk-aaaaaaaaaa', 'l-1', now);
  assert.ok(isInvite('talk-aaaaaaaaaa', 'l-1', inv, now));
  assert.ok(!isInvite('talk-aaaaaaaaaa', 'l-2', inv, now));
  assert.ok(!isInvite('talk-bbbbbbbbbb', 'l-1', inv, now));
  assert.ok(!isInvite('talk-aaaaaaaaaa', 'l-1', inv, now + (INVITE_SECONDS + 5) * 1000));
});

test('the host signs in and starts a talk with a topic', async () => {
  assert.equal((await signIn(request('/x', null, { passcode: 'nope' }))).status, 403);
  assert.equal((await signIn(request('/x', null, { passcode: 'host passcode for tests' }))).status, 200);
  assert.equal((await startTalk(request('/x', null, { topic: 'Jazz' }))).status, 401);
  assert.equal((await startTalk(request('/x', hostCookie(), { topic: '' }))).status, 400);
  const { id, page } = await (await startTalk(request('/x', hostCookie(), { topic: 'Jazz in 1959' }))).json();
  assert.ok(roomOf(id));
  assert.equal(page, `/talk/${id}?topic=Jazz%20in%201959`);
});

test('a listener enters a name; the server picks the identity', async () => {
  assert.equal((await enterName(request('/x', null, { name: '' }))).status, 400);
  const res = await enterName(request('/x', null, { name: 'Kim' }));
  const value = /audio-rooms-listener=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
  const l = listenerOf(value)!;
  assert.equal(l.name, 'Kim');
  assert.match(l.identity, /^l-[0-9a-f]{10}$/);
});

test('tokens by role: host and speakers publish the microphone, listeners only listen', async () => {
  const id = newTalkId();
  const room = roomOf(id)!;
  const claims = async (cookie: string, body: unknown) => {
    const data = await (await token(request('/x', cookie, body), params(id))).json();
    return { role: data.role, ...decodeToken(data.token).claims };
  };
  const h = await claims(hostCookie(), { topic: 'Jazz' });
  assert.equal(h.role, 'host');
  assert.equal(h.sub, 'host');
  assert.equal(h.room, room);
  assert.equal(h.maxResolution, 'audio');
  assert.deepEqual(h.grants, { publish: true, subscribe: true, sources: ['microphone'], message: true });
  assert.equal(h.metadata, JSON.stringify({ role: 'host', topic: 'Jazz' }));

  const cookie = listenerCookie('Kim');
  const l = await claims(cookie, {});
  assert.equal(l.role, 'listener');
  assert.deepEqual(l.grants, { publish: false, subscribe: true, message: true });
  assert.equal(l.name, 'Kim');

  const s = await claims(cookie, { invite: invite(room, l.sub) });
  assert.equal(s.role, 'speaker');
  assert.equal(s.sub, l.sub);
  assert.deepEqual(s.grants, { publish: true, subscribe: true, sources: ['microphone'], message: true });
  // Someone else's invitation, or one for another talk, gives a listener token.
  assert.equal((await claims(listenerCookie('Lee'), { invite: invite(room, l.sub) })).role, 'listener');
  assert.equal((await claims(cookie, { invite: invite('talk-zzzzzzzzzz', l.sub) })).role, 'listener');
});

test('no token without a name, or for a made-up talk', async () => {
  const id = newTalkId();
  assert.equal((await token(request('/x', null, {}), params(id))).status, 401);
  assert.equal((await token(request('/x', 'audio-rooms-listener=forged.value', {}), params(id))).status, 401);
  assert.equal((await token(request('/x', listenerCookie(), {}), params('abcdefghij-aaaaaaaaaaaa'))).status, 404);
});
