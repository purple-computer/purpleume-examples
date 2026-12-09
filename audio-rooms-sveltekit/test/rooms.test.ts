// The host's actions with a stand-in for purpleUMe's REST API.
import { PurpleumeClient } from '@purpleume/server';
import { expect, test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { endRoom, invite, moveToAudience, mute, removeFromRoom } from '../src/lib/server/rooms.ts';
import { API_SECRET } from './secrets.ts';

/** purpleUMe's REST API, faked: records the requests and answers with `status`. */
function fakeApi(status = 204) {
  const requests: { method: string; url: string; body?: unknown }[] = [];
  const client = new PurpleumeClient({
    apiSecret: API_SECRET,
    maxRetries: 0,
    fetch: async (input, init) => {
      requests.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const body = status === 204 ? null : JSON.stringify({ error: { code: 'not_found', message: 'not here' } });
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

const API = 'https://api.purpleume.com/v1/rooms/talk-0123456789';

async function setup() {
  const store = new MemoryStore();
  const room = { id: 'talk-0123456789', topic: 'Talk', host: 'u-host', hostName: 'Hana', createdAt: Date.now() };
  await store.createRoom(room);
  return { store, room };
}

test('invite records the promotion, then sends the invitation to that listener only, from the server', async () => {
  const { store, room } = await setup();
  const api = fakeApi();
  await invite(store, api.client, room, 'u-lee');
  expect(await store.role(room, 'u-lee')).toBe('speaker');
  expect(api.requests).toEqual([{ method: 'POST', url: `${API}/messages`, body: { topic: 'invite', payload: 'speak', to: ['u-lee'] } }]);
});

test('mute and unmute a speaker microphone', async () => {
  const { room } = await setup();
  const api = fakeApi();
  await mute(api.client, room, 'u-sam', true);
  await mute(api.client, room, 'u-sam', false);
  expect(api.requests.map((r) => [r.method, r.url, r.body])).toEqual([
    ['POST', `${API}/participants/u-sam/mute`, { muted: true, sources: ['microphone'] }],
    ['POST', `${API}/participants/u-sam/mute`, { muted: false, sources: ['microphone'] }],
  ]);
});

test('to the audience: listener again, removed without a ban so the page rejoins', async () => {
  const { store, room } = await setup();
  await store.setRole(room.id, 'u-sam', 'speaker');
  const api = fakeApi();
  await moveToAudience(store, api.client, room, 'u-sam');
  expect(await store.role(room, 'u-sam')).toBe('listener');
  expect(api.requests).toEqual([{ method: 'DELETE', url: `${API}/participants/u-sam`, body: undefined }]);
});

test('remove: no more tokens, and a ban for the current one; someone who already left is still marked', async () => {
  const { store, room } = await setup();
  const api = fakeApi();
  await removeFromRoom(store, api.client, room, 'u-bad');
  expect(await store.role(room, 'u-bad')).toBe('removed');
  expect(api.requests[0]).toMatchObject({ method: 'DELETE', url: `${API}/participants/u-bad?ban=true` });

  const gone = fakeApi(404);
  await removeFromRoom(store, gone.client, room, 'u-gone');
  expect(await store.role(room, 'u-gone')).toBe('removed');
});

test('end closes the room on purpleUMe and forgets it', async () => {
  const { store, room } = await setup();
  const api = fakeApi();
  await endRoom(store, api.client, room);
  expect(await store.getRoom(room.id)).toBeNull();
  expect(api.requests).toEqual([{ method: 'DELETE', url: API, body: undefined }]);
});

test('errors other than not_found reach the route', async () => {
  const { store, room } = await setup();
  const api = fakeApi(500);
  await expect(removeFromRoom(store, api.client, room, 'u-x')).rejects.toThrow();
});
