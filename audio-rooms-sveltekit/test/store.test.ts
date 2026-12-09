import { expect, test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { isRoomId, MAX_ROOMS, newRoomId, ROOM_SECONDS } from '../src/lib/server/store.ts';

const room = (id: string, createdAt = Date.now()) => ({ id, topic: 'Topic', host: 'u-host', hostName: 'Hana', createdAt });

test('room ids come from the topic and a random part, and are valid room names', () => {
  const id = newRoomId('Friday night: jazz & talk!');
  expect(id).toMatch(/^friday-night-jazz-talk-[0-9a-f]{10}$/);
  expect(isRoomId(id)).toBe(true);
  expect(newRoomId('???')).toMatch(/^room-[0-9a-f]{10}$/);
  expect(newRoomId('e2e audio-rooms-sveltekit abc')).toMatch(/^e2e-audio-rooms-sveltekit-abc-/);
  expect(isRoomId('../etc')).toBe(false);
  expect(newRoomId('x'.repeat(200)).length).toBeLessThanOrEqual(51);
});

test('roles: the host by the record, speakers by promotion, listeners by default, removed for good', async () => {
  const store = new MemoryStore();
  const r = room('talk-0123456789');
  await store.createRoom(r);
  expect(await store.role(r, 'u-host')).toBe('host');
  expect(await store.role(r, 'u-a')).toBe('listener');
  await store.setRole(r.id, 'u-a', 'speaker');
  expect(await store.role(r, 'u-a')).toBe('speaker');
  await store.setRole(r.id, 'u-a', 'listener');
  expect(await store.role(r, 'u-a')).toBe('listener');
  await store.markRemoved(r.id, 'u-a');
  expect(await store.role(r, 'u-a')).toBe('removed');
  // Another room is not affected.
  const other = room('other-0123456789');
  await store.createRoom(other);
  expect(await store.role(other, 'u-a')).toBe('listener');
});

test('the rooms list shows the host and the speakers, newest room first, and forgets ended and old rooms', async () => {
  let now = 1_000_000;
  const store = new MemoryStore(() => now);
  await store.createRoom(room('old-0123456789', now - 10));
  await store.createRoom(room('new-0123456789', now));
  await store.seen('new-0123456789', { identity: 'u-a', name: 'Ana', role: 'listener' });
  await store.seen('new-0123456789', { identity: 'u-b', name: 'Bo', role: 'listener' });
  await store.setRole('new-0123456789', 'u-b', 'speaker');
  const list = await store.listRooms();
  expect(list.map((r) => r.id)).toEqual(['new-0123456789', 'old-0123456789']);
  expect((await store.speakers(list[0]!)).map((p) => p.name)).toEqual(['Hana', 'Bo']);

  await store.deleteRoom('new-0123456789');
  expect(await store.getRoom('new-0123456789')).toBeNull();
  now += ROOM_SECONDS * 1000 + 1;
  expect(await store.listRooms()).toEqual([]);
});

test('the list keeps at most MAX_ROOMS rooms', async () => {
  const store = new MemoryStore();
  for (let i = 0; i < MAX_ROOMS + 5; i++) await store.createRoom(room(`r${i}-0123456789`, Date.now() + i));
  expect((await store.listRooms()).length).toBe(MAX_ROOMS);
});

test('rate limits count per key within the window', async () => {
  let now = 0;
  const store = new MemoryStore(() => now);
  expect(await store.hit('k', 2, 60)).toBe(true);
  expect(await store.hit('k', 2, 60)).toBe(true);
  expect(await store.hit('k', 2, 60)).toBe(false);
  now += 61_000;
  expect(await store.hit('k', 2, 60)).toBe(true);
});
