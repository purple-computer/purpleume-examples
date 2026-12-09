import { PurpleumeClient } from '@purpleume/server';
import { expect, test } from 'vitest';

import { endClass, setSpeaking } from '../src/lib/server/class-actions.ts';
import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { API_SECRET } from './secrets.ts';

/** purpleUMe's REST API, faked: records the requests and answers with `status`. */
function fakeApi(status = 204) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const client = new PurpleumeClient({
    apiSecret: API_SECRET,
    maxRetries: 0,
    fetch: async (input, init) => {
      requests.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const body = status === 404 ? JSON.stringify({ error: { code: 'not_found', message: 'not here' } }) : null;
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

async function classWithStudent() {
  const store = new MemoryStore();
  await store.createClass('K7MQ2D', { room: 'class-1' });
  await store.addStudent('K7MQ2D', 's-1');
  return store;
}

test('Allow to speak records the decision, lifts the mute and tells that student only', async () => {
  const store = await classWithStudent();
  const api = fakeApi();
  expect(await setSpeaking(store, api.client, 'K7MQ2D', 's-1', true)).toEqual({ status: 200, delivered: true });
  expect(await store.isAllowed('K7MQ2D', 's-1')).toBe(true);
  expect(api.requests).toEqual([
    { method: 'POST', url: 'https://api.purpleume.com/v1/rooms/class-1/participants/s-1/mute', body: { muted: false, sources: ['camera', 'microphone'] } },
    { method: 'POST', url: 'https://api.purpleume.com/v1/rooms/class-1/messages', body: { topic: 'speak', payload: '{"allowed":true}', to: ['s-1'] } },
  ]);
});

test('Stop speaking mutes camera and microphone for the room at once', async () => {
  const store = await classWithStudent();
  await store.setAllowed('K7MQ2D', 's-1', true);
  const api = fakeApi();
  await setSpeaking(store, api.client, 'K7MQ2D', 's-1', false);
  expect(await store.isAllowed('K7MQ2D', 's-1')).toBe(false);
  expect(api.requests[0]?.body).toEqual({ muted: true, sources: ['camera', 'microphone'] });
  expect(api.requests[1]?.body).toMatchObject({ topic: 'speak', payload: '{"allowed":false}' });
});

test('a student who is not connected right now: recorded, but not delivered', async () => {
  const store = await classWithStudent();
  const api = fakeApi(404);
  expect(await setSpeaking(store, api.client, 'K7MQ2D', 's-1', true)).toEqual({ status: 200, delivered: false });
  expect(await store.isAllowed('K7MQ2D', 's-1')).toBe(true);
});

test('only students of this class, and only while it lasts', async () => {
  const store = await classWithStudent();
  const api = fakeApi();
  expect(await setSpeaking(store, api.client, 'K7MQ2D', 's-other', true)).toEqual({ status: 404 });
  expect(await setSpeaking(store, api.client, 'K7MQ2D', 42, true)).toEqual({ status: 404 });
  expect(await setSpeaking(store, api.client, 'AAAAAA', 's-1', true)).toEqual({ status: 404 });
  expect(api.requests).toEqual([]);
});

test('End class forgets the class first, then closes the room; an empty room is not an error', async () => {
  const store = await classWithStudent();
  const api = fakeApi();
  await endClass(store, api.client, 'K7MQ2D');
  expect(await store.getClass('K7MQ2D')).toBeNull();
  expect(api.requests).toEqual([{ method: 'DELETE', url: 'https://api.purpleume.com/v1/rooms/class-1', body: undefined }]);

  const empty = await classWithStudent();
  await expect(endClass(empty, fakeApi(404).client, 'K7MQ2D')).resolves.toBeUndefined();
  expect(await empty.getClass('K7MQ2D')).toBeNull();
});
