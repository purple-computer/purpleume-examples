// @vitest-environment node
import { describe, expect, test } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { handle } = await import('../api/mute.js');
const { seatFor } = await import('../api/_lib.js');

const HOST = 'user-00000000-0000-4000-8000-000000000001';
const GUEST = 'user-00000000-0000-4000-8000-000000000002';

/** A stand-in for PurpleumeClient that records the calls. */
function fakeClient(fail) {
  const calls = [];
  return {
    calls,
    participants: {
      async mute(room, identity, request) {
        if (fail) throw fail;
        calls.push({ room, identity, request });
      },
    },
  };
}

function request(body) {
  return new Request('http://localhost/api/mute', { method: 'POST', body: JSON.stringify(body) });
}

describe('POST /api/mute', () => {
  test('the host mutes a guest microphone through the REST API', async () => {
    const api = fakeClient();
    const res = await handle(
      request({ room: 'standup', seat: seatFor('standup', HOST, 'host'), identity: GUEST, source: 'microphone', muted: true }),
      api,
    );
    expect(res.status).toBe(200);
    expect(api.calls).toEqual([{ room: 'standup', identity: GUEST, request: { muted: true, sources: ['microphone'] } }]);
  });

  test('the host lifts the mute of a camera', async () => {
    const api = fakeClient();
    await handle(request({ room: 'standup', seat: seatFor('standup', HOST, 'host'), identity: GUEST, source: 'camera', muted: false }), api);
    expect(api.calls[0].request).toEqual({ muted: false, sources: ['camera'] });
  });

  test('a guest, a host of another room and a made-up seat are refused', async () => {
    const api = fakeClient();
    const body = { room: 'standup', identity: HOST, source: 'microphone', muted: true };
    expect((await handle(request({ ...body, seat: seatFor('standup', GUEST, 'guest') }), api)).status).toBe(403);
    expect((await handle(request({ ...body, seat: seatFor('other', HOST, 'host') }), api)).status).toBe(403);
    expect((await handle(request({ ...body, seat: `${GUEST}.host.made-up` }), api)).status).toBe(403);
    expect((await handle(request({ ...body, role: 'host' }), api)).status).toBe(403);
    expect(api.calls).toEqual([]);
  });

  test('bad input answers 400', async () => {
    const api = fakeClient();
    const seat = seatFor('standup', HOST, 'host');
    expect((await handle(request({ room: 'standup', seat, identity: GUEST, source: 'screen', muted: true }), api)).status).toBe(400);
    expect((await handle(request({ room: 'standup', seat, identity: 'x', source: 'camera', muted: true }), api)).status).toBe(400);
    expect((await handle(request({ room: 'standup', seat, identity: GUEST, source: 'camera', muted: 'yes' }), api)).status).toBe(400);
    expect(api.calls).toEqual([]);
  });

  test('a participant who already left answers 404', async () => {
    const api = fakeClient(Object.assign(new Error('gone'), { status: 404, code: 'not_found' }));
    const res = await handle(
      request({ room: 'standup', seat: seatFor('standup', HOST, 'host'), identity: GUEST, source: 'microphone', muted: true }),
      api,
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('not_found');
  });

  test('without the secret it says what to set', async () => {
    const res = await handle(request({}), null);
    expect(res.status).toBe(500);
  });
});
