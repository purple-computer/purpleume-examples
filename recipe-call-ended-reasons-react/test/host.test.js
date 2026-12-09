// @vitest-environment node
import { beforeEach, expect, test } from 'vitest';

// A made-up secret of the right shape: nothing is sent, the client is replaced.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { seatFor, setClient, setNoteDelay } = await import('../api/_lib.js');
const { POST: remove } = await import('../api/remove.js');
const { POST: close } = await import('../api/close.js');

const HOST = 'host-11111111-1111-1111-1111-111111111111';
const GUEST = 'guest-22222222-2222-2222-2222-222222222222';
const ROOM = 'ended-lobby';

// Records what would have gone to the REST API, in order.
let calls;
beforeEach(() => {
  calls = [];
  setNoteDelay(0);
  setClient({
    rooms: {
      sendMessage: async (room, req) => void calls.push(['message', room, req]),
      close: async (room) => void calls.push(['close', room]),
    },
    participants: {
      remove: async (room, identity) => void calls.push(['remove', room, identity]),
    },
  });
});

let n = 0;
const request = (path, body) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` },
    body: JSON.stringify(body),
  });

test('a host removes someone: the sentence first, to that person only, then the removal', async () => {
  const res = await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST, note: 'See you next time.' }));
  expect(res.status).toBe(200);
  expect(calls).toEqual([
    ['message', ROOM, { topic: 'end-reason', payload: '{"text":"See you next time."}', to: [GUEST] }],
    ['remove', ROOM, GUEST],
  ]);
});

test('without a sentence, a default one is sent', async () => {
  await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST }));
  expect(JSON.parse(calls[0][2].payload).text).toMatch(/removed you/);
});

test('a guest, a forged seat or a seat of another room cannot remove anyone', async () => {
  for (const seat of [seatFor(ROOM, GUEST), `${HOST}.forged`, seatFor('ended-other', HOST), undefined]) {
    expect((await remove(request('/api/remove', { room: 'lobby', seat, identity: GUEST }))).status).toBe(403);
  }
  expect(calls).toHaveLength(0);
});

test("the identity must be one of this sample's, and not the host itself", async () => {
  const seat = seatFor(ROOM, HOST);
  expect((await remove(request('/api/remove', { room: 'lobby', seat, identity: 'admin' }))).status).toBe(400);
  expect((await remove(request('/api/remove', { room: 'lobby', seat, identity: HOST }))).status).toBe(400);
  expect(calls).toHaveLength(0);
});

test('someone who already left answers 404', async () => {
  const gone = async () => {
    throw Object.assign(new Error('nope'), { code: 'not_found' });
  };
  setClient({ rooms: { sendMessage: gone }, participants: { remove: gone } });
  expect((await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST }))).status).toBe(404);
});

test('a host ends the call for everyone: a sentence to all, then close', async () => {
  expect((await close(request('/api/close', { room: 'lobby', seat: seatFor(ROOM, HOST) }))).status).toBe(200);
  expect(calls[0][0]).toBe('message');
  expect(calls[0][2].to).toBeUndefined();
  expect(calls[1]).toEqual(['close', ROOM]);
  expect((await close(request('/api/close', { room: 'lobby', seat: seatFor(ROOM, GUEST) }))).status).toBe(403);
});
