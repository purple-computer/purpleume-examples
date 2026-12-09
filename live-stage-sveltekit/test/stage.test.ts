import { ApiError } from '@purpleume/server';
import { expect, test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { sendToAudience } from '../src/lib/server/stage.ts';
import { ROOM } from '../src/lib/server/tokens.ts';

/** A stand-in for the REST client: records the removals, or fails with `error`. */
function fakeClient(error?: unknown) {
  const removed: unknown[][] = [];
  const client = {
    participants: {
      remove: async (...args: unknown[]) => {
        removed.push(args);
        if (error) throw error;
      },
    },
  } as unknown as Parameters<typeof sendToAudience>[1];
  return { client, removed };
}

async function guestOnStage(s: MemoryStore) {
  await s.setHand('v-a', true);
  await s.bring('v-a', 'v-a.stage-1');
}

test('sending back moves the guest to the audience first, then removes the stage identity with ban', async () => {
  const s = new MemoryStore();
  await guestOnStage(s);
  const { client, removed } = fakeClient();
  expect(await sendToAudience(s, client, 'v-a')).toBe(true);
  expect(removed).toEqual([[ROOM, 'v-a.stage-1', { ban: true }]]);
  expect((await s.touch('v-a')).state).toBe('audience');

  await s.setHand('v-a', true);
  await s.bring('v-a', 'v-a.stage-2');
  await sendToAudience(s, client, 'v-a', 'e2e-room');
  expect(removed[1]).toEqual(['e2e-room', 'v-a.stage-2', { ban: true }]);
});

test('a viewer who is not on stage is not removed from the room', async () => {
  const s = new MemoryStore();
  await s.touch('v-a');
  const { client, removed } = fakeClient();
  expect(await sendToAudience(s, client, 'v-a')).toBe(false);
  expect(removed).toEqual([]);
});

test('a guest who already left the room (not_found) is still sent back; other errors are thrown', async () => {
  const s = new MemoryStore();
  await guestOnStage(s);
  const gone = new ApiError({ status: 404, code: 'not_found', message: 'participant not found' });
  expect(await sendToAudience(s, fakeClient(gone).client, 'v-a')).toBe(true);

  await s.setHand('v-a', true);
  await s.bring('v-a', 'v-a.stage-2');
  await expect(sendToAudience(s, fakeClient(new Error('network')).client, 'v-a')).rejects.toThrow('network');
});
