// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

// The REST client, recorded instead of sent.
const calls = vi.hoisted(() => ({ muted: [], fail: null }));
vi.mock('@purpleume/server', async (orig) => {
  const real = await orig();
  class PurpleumeClient {
    participants = {
      mute: async (room, identity, request) => {
        if (calls.fail) throw calls.fail;
        calls.muted.push({ room, identity, request });
      },
    };
  }
  return { ...real, PurpleumeClient };
});

const { POST } = await import('../api/mute.js');
const { moderatorProofFor } = await import('../api/_lib.js');
const { ApiError } = await import('@purpleume/server');

afterEach(() => {
  calls.muted = [];
  calls.fail = null;
});

let n = 0;
const mute = async (body) => {
  const res = await POST(new Request('http://localhost/api/mute', { method: 'POST', headers: { 'x-forwarded-for': `203.0.113.${++n}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const proof = () => moderatorProofFor('appt-812', 'user-dr');

describe('POST /api/mute', () => {
  test('the moderator mutes and lifts the mute of a microphone', async () => {
    expect((await mute({ room: 'appt-812', identity: 'user-dr', moderatorProof: proof(), target: 'user-pt', muted: true })).status).toBe(200);
    expect((await mute({ room: 'appt-812', identity: 'user-dr', moderatorProof: proof(), target: 'user-pt', muted: false })).status).toBe(200);
    expect(calls.muted).toEqual([
      { room: 'appt-812', identity: 'user-pt', request: { muted: true, sources: ['microphone'] } },
      { room: 'appt-812', identity: 'user-pt', request: { muted: false, sources: ['microphone'] } },
    ]);
  });

  test('without a valid moderator proof nothing happens', async () => {
    for (const body of [
      { room: 'appt-812', identity: 'user-dr', target: 'user-pt', muted: true },
      { room: 'appt-812', identity: 'user-dr', moderatorProof: 'forged', target: 'user-pt', muted: true },
      { room: 'appt-813', identity: 'user-dr', moderatorProof: proof(), target: 'user-pt', muted: true },
      { room: 'appt-812', identity: 'user-pt', moderatorProof: proof(), target: 'user-dr', muted: true },
    ]) {
      expect((await mute(body)).status).toBe(403);
    }
    expect(calls.muted).toEqual([]);
  });

  test('bad input and someone already gone', async () => {
    expect((await mute({ room: 'other-room', identity: 'user-dr', moderatorProof: proof(), target: 'x', muted: true })).status).toBe(400);
    expect((await mute({ room: 'appt-812', identity: 'user-dr', moderatorProof: proof(), target: 'x' })).status).toBe(400);
    expect((await mute({ room: 'appt-812', identity: 'user-dr', moderatorProof: proof(), muted: true })).status).toBe(400);
    calls.fail = new ApiError({ status: 404, code: 'not_found', message: 'No such participant.' });
    expect((await mute({ room: 'appt-812', identity: 'user-dr', moderatorProof: proof(), target: 'user-gone', muted: true })).status).toBe(404);
  });
});
