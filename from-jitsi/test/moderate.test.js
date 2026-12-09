// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, setRest, ACTIONS } = await import('../api/moderate.js');
const { seatFor } = await import('../api/_lib.js');

const MOD = 'mod-00000000-0000-4000-8000-00000000000a';
const USER = 'user-00000000-0000-4000-8000-00000000000b';
const ROOM = 'team-sync';

let calls;
let fail;
beforeEach(() => {
  calls = [];
  fail = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  setRest({
    participants: {
      mute: async (...args) => {
        calls.push(['mute', ...args]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
      remove: async (...args) => {
        calls.push(['remove', ...args]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  });
});

let n = 0;
function request(body) {
  return new Request('http://localhost/api/moderate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${++n % 250}` },
    body: JSON.stringify(body),
  });
}

describe('POST /api/moderate', () => {
  test('a moderator mutes the microphone, stops the video, allows both again', async () => {
    const seat = seatFor(ROOM, MOD);
    for (const action of ['mute', 'stop-video', 'allow']) {
      expect((await POST(request({ room: ROOM, seat, action, identity: USER }))).status).toBe(200);
    }
    expect(calls).toEqual([
      ['mute', ROOM, USER, { muted: true, sources: ['microphone'] }],
      ['mute', ROOM, USER, { muted: true, sources: ['camera'] }],
      ['mute', ROOM, USER, { muted: false, sources: ['microphone', 'camera'] }],
    ]);
  });

  test('kick removes the participant', async () => {
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, MOD), action: 'kick', identity: USER }))).status).toBe(200);
    expect(calls).toEqual([['remove', ROOM, USER]]);
  });

  test('only a moderator seat of this room counts', async () => {
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, USER), action: 'kick', identity: MOD }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, seat: seatFor('other-room', MOD), action: 'kick', identity: USER }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, seat: `${MOD}.forged`, action: 'kick', identity: USER }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, action: 'kick', identity: USER }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  test('unknown actions, bad identities and yourself are refused', async () => {
    const seat = seatFor(ROOM, MOD);
    expect((await POST(request({ room: ROOM, seat, action: 'ban-everyone', identity: USER }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'toString', identity: USER }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'kick', identity: 'not an identity' }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'kick', identity: MOD }))).status).toBe(400);
    expect(calls).toEqual([]);
    expect(Object.keys(ACTIONS)).toEqual(['mute', 'stop-video', 'allow', 'kick']);
  });

  test('someone who is not in the room gives 404', async () => {
    fail = 'not_found';
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, MOD), action: 'mute', identity: USER }))).status).toBe(404);
  });
});
