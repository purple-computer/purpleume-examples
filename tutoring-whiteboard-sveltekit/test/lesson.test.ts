import { PurpleumeError, type Participant } from '@purpleume/rtc';
import { expect, test } from 'vitest';

import { describeError, linkFromHash, post, sendInOrder, tileOf, type Sender } from '../src/lib/lesson.svelte.ts';

const LINK = `lesson-0123456789ab.student.9999999999.${'a'.repeat(43)}`;

test('the lesson link is read from the hash, and a malformed one is ignored', () => {
  expect(linkFromHash(`#lesson=${LINK}`)).toBe(LINK);
  expect(linkFromHash(`#lesson=${LINK.slice(0, -1)}`)).toBeNull();
  expect(linkFromHash('')).toBeNull();
});

test('a tile carries the role from the identity, and the microphone only for remote participants', () => {
  const mic = { id: 'mic' };
  const p = (identity: string, isLocal: boolean) =>
    ({ identity, name: 'N', isLocal, getPublication: (s: string) => (s === 'microphone' ? { track: mic } : undefined) }) as unknown as Participant;
  expect(tileOf(p('tutor-1', false))).toMatchObject({ role: 'tutor', microphone: mic, camera: undefined });
  expect(tileOf(p('student-1', true))).toMatchObject({ role: 'student', microphone: undefined });
});

const notConnected = () => Object.assign(Object.create(PurpleumeError.prototype), { code: 'not_connected', message: 'not connected' }) as PurpleumeError;

test('board messages go out in order, 80 ms apart, to the newcomer only when `to` is set', async () => {
  const sent: string[] = [];
  const pauses: number[] = [];
  const room: Sender = { sendMessage: async (payload, options) => (sent.push(`${options?.topic}:${options?.to ?? '*'}:${payload}`), {}) as never };
  await sendInOrder(room, ['a', 'b', 'c'], 'student-1', async (ms) => void pauses.push(ms));
  expect(sent).toEqual(['board:student-1:a', 'board:student-1:b', 'board:student-1:c']);
  expect(pauses).toEqual([80, 80]);
});

test('a send refused as not_connected right after messages open is tried again, up to three times', async () => {
  let calls = 0;
  const pauses: number[] = [];
  const flaky: Sender = {
    sendMessage: async () => {
      if (++calls < 3) throw notConnected();
      return {} as never;
    },
  };
  await sendInOrder(flaky, ['hello'], undefined, async (ms) => void pauses.push(ms));
  expect(calls).toBe(3);
  expect(pauses).toEqual([300, 300]);

  let tries = 0;
  const down: Sender = { sendMessage: async () => { tries++; throw notConnected(); } };
  await sendInOrder(down, ['x'], undefined, async () => {});
  expect(tries).toBe(4);

  let other = 0;
  const refused: Sender = { sendMessage: async () => { other++; throw new Error('forbidden'); } };
  await sendInOrder(refused, ['x'], undefined, async () => {});
  expect(other).toBe(1);
});

test("the route's JSON error is shown as it is", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'link: not a lesson of this server, or expired' }), { status: 403 });
  try {
    await expect(post('/api/token', {})).rejects.toThrow(/^link:/);
  } finally {
    globalThis.fetch = real;
  }
  expect(describeError(notConnected())).toBe('not_connected: not connected');
});
