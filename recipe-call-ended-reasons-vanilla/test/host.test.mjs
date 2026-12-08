import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// A made-up secret of the right shape: nothing is sent, the client is replaced.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { seatFor } = await import('../api/token.js');
const { setClient, setNoteDelay } = await import('../api/host.js');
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
      sendMessage: async (room, req) => { calls.push(['message', room, req]); },
      close: async (room) => { calls.push(['close', room]); },
    },
    participants: {
      remove: async (room, identity, params) => { calls.push(['remove', room, identity, params]); },
    },
  });
});

let n = 0;
const request = (path, body) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` },
  body: JSON.stringify(body),
});

test('a host removes someone: the sentence first, to that person only, then the removal', async () => {
  const res = await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST, note: 'See you next time.' }));
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0], ['message', ROOM, { topic: 'end-reason', payload: '{"text":"See you next time."}', to: [GUEST] }]);
  assert.deepEqual(calls[1].slice(0, 3), ['remove', ROOM, GUEST]);
});

test('without a sentence, a default one is sent', async () => {
  await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST }));
  assert.match(JSON.parse(calls[0][2].payload).text, /removed you/);
});

test('a guest, a forged seat or a seat of another room cannot remove anyone', async () => {
  for (const seat of [seatFor(ROOM, GUEST), `${HOST}.forged`, seatFor('ended-other', HOST), undefined]) {
    const res = await remove(request('/api/remove', { room: 'lobby', seat, identity: GUEST }));
    assert.equal(res.status, 403);
  }
  assert.equal(calls.length, 0);
});

test('the identity must be one of this sample\'s, and not the host itself', async () => {
  const seat = seatFor(ROOM, HOST);
  assert.equal((await remove(request('/api/remove', { room: 'lobby', seat, identity: 'admin' }))).status, 400);
  assert.equal((await remove(request('/api/remove', { room: 'lobby', seat, identity: HOST }))).status, 400);
  assert.equal(calls.length, 0);
});

test('someone who already left answers 404', async () => {
  setClient({
    rooms: { sendMessage: async () => { throw Object.assign(new Error('nope'), { code: 'not_found' }); } },
    participants: { remove: async () => { throw Object.assign(new Error('nope'), { code: 'not_found' }); } },
  });
  const res = await remove(request('/api/remove', { room: 'lobby', seat: seatFor(ROOM, HOST), identity: GUEST }));
  assert.equal(res.status, 404);
});

test('a host ends the call for everyone: a sentence to all, then close', async () => {
  const res = await close(request('/api/close', { room: 'lobby', seat: seatFor(ROOM, HOST) }));
  assert.equal(res.status, 200);
  assert.equal(calls[0][0], 'message');
  assert.equal(calls[0][2].to, undefined);
  assert.deepEqual(calls[1], ['close', ROOM]);
  assert.equal((await close(request('/api/close', { room: 'lobby', seat: seatFor(ROOM, GUEST) }))).status, 403);
});
