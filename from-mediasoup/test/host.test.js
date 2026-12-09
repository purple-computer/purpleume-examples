// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, setRest, ACTIONS } = await import('../api/host.js');
const { seatFor } = await import('../api/_lib.js');

const HOST = 'host-00000000-0000-4000-8000-00000000000a';
const PEER = 'peer-00000000-0000-4000-8000-00000000000b';
const VIEWER = 'viewer-00000000-0000-4000-8000-00000000000c';
const ROOM = 'team-sync';

let calls;
let fail;
beforeEach(() => {
  calls = [];
  fail = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const record =
    (name) =>
    async (...args) => {
      calls.push([name, ...args]);
      if (fail) throw Object.assign(new Error(fail), { code: fail });
    };
  setRest({ participants: { mute: record('mute'), remove: record('remove') } });
});

let n = 0;
function request(body) {
  return new Request('http://localhost/api/host', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${++n % 250}` },
    body: JSON.stringify(body),
  });
}

describe('POST /api/host', () => {
  test('pause the mic, pause the webcam, resume both: server mutes by source', async () => {
    const seat = seatFor(ROOM, HOST);
    for (const action of ['pause-mic', 'pause-webcam', 'resume']) {
      expect((await POST(request({ room: ROOM, seat, action, identity: PEER }))).status).toBe(200);
    }
    expect(calls).toEqual([
      ['mute', ROOM, PEER, { muted: true, sources: ['microphone'] }],
      ['mute', ROOM, PEER, { muted: true, sources: ['camera'] }],
      ['mute', ROOM, PEER, { muted: false, sources: ['microphone', 'camera'] }],
    ]);
  });

  test('close-peer removes the participant, viewers included', async () => {
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, HOST), action: 'close-peer', identity: VIEWER }))).status).toBe(200);
    expect(calls).toEqual([['remove', ROOM, VIEWER]]);
  });

  test('only a host seat of this room counts', async () => {
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, PEER), action: 'close-peer', identity: HOST }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, seat: seatFor('other-room', HOST), action: 'close-peer', identity: PEER }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, seat: `${HOST}.forged`, action: 'close-peer', identity: PEER }))).status).toBe(403);
    expect((await POST(request({ room: ROOM, action: 'close-peer', identity: PEER }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  test('unknown actions, bad identities and yourself are refused', async () => {
    const seat = seatFor(ROOM, HOST);
    expect((await POST(request({ room: ROOM, seat, action: 'close-router', identity: PEER }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'toString', identity: PEER }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'close-peer', identity: 'not an identity' }))).status).toBe(400);
    expect((await POST(request({ room: ROOM, seat, action: 'close-peer', identity: HOST }))).status).toBe(400);
    expect(calls).toEqual([]);
    expect(Object.keys(ACTIONS)).toEqual(['pause-mic', 'pause-webcam', 'resume', 'close-peer']);
  });

  test('a peer who is not in the room gives 404', async () => {
    fail = 'not_found';
    expect((await POST(request({ room: ROOM, seat: seatFor(ROOM, HOST), action: 'pause-mic', identity: PEER }))).status).toBe(404);
  });
});
