// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, setRest, ACTIONS } = await import('../api/host.js');
const { seatFor } = await import('../api/_lib.js');
const { roomForTopic } = await import('../api/_zoom.js');

const HOST = 'host-00000000-0000-4000-8000-00000000000a';
const USER = 'user-00000000-0000-4000-8000-00000000000b';
const TOPIC = 'Weekly review';
const ROOM = roomForTopic(TOPIC);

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
  setRest({ participants: { mute: record('mute'), remove: record('remove') }, rooms: { close: record('close') } });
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
  test('the host mutes a microphone and allows it again, in the room made from the topic', async () => {
    const seat = seatFor(ROOM, HOST);
    for (const action of ['mute', 'allow']) {
      expect((await POST(request({ topic: TOPIC, seat, action, identity: USER }))).status).toBe(200);
    }
    expect(calls).toEqual([
      ['mute', ROOM, USER, { muted: true, sources: ['microphone'] }],
      ['mute', ROOM, USER, { muted: false, sources: ['microphone'] }],
    ]);
  });

  test('remove takes the participant out; end closes the room for everyone', async () => {
    const seat = seatFor(ROOM, HOST);
    expect((await POST(request({ topic: TOPIC, seat, action: 'remove', identity: USER }))).status).toBe(200);
    expect((await POST(request({ topic: TOPIC, seat, action: 'end' }))).status).toBe(200);
    expect(calls).toEqual([
      ['remove', ROOM, USER],
      ['close', ROOM],
    ]);
  });

  test('only a host seat of this session counts', async () => {
    expect((await POST(request({ topic: TOPIC, seat: seatFor(ROOM, USER), action: 'end' }))).status).toBe(403);
    expect((await POST(request({ topic: 'Other', seat: seatFor(ROOM, HOST), action: 'end' }))).status).toBe(403);
    expect((await POST(request({ topic: TOPIC, seat: `${HOST}.forged`, action: 'remove', identity: USER }))).status).toBe(403);
    expect((await POST(request({ topic: TOPIC, action: 'end' }))).status).toBe(403);
    expect((await POST(request({ seat: seatFor(ROOM, HOST), action: 'end' }))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  test('unknown actions, bad identities and yourself are refused', async () => {
    const seat = seatFor(ROOM, HOST);
    expect((await POST(request({ topic: TOPIC, seat, action: 'makeHost', identity: USER }))).status).toBe(400);
    expect((await POST(request({ topic: TOPIC, seat, action: 'toString', identity: USER }))).status).toBe(400);
    expect((await POST(request({ topic: TOPIC, seat, action: 'remove', identity: 'not an identity' }))).status).toBe(400);
    expect((await POST(request({ topic: TOPIC, seat, action: 'mute', identity: HOST }))).status).toBe(400);
    expect(calls).toEqual([]);
    expect(Object.keys(ACTIONS)).toEqual(['mute', 'allow', 'remove', 'end']);
  });

  test('a room that is not open, or someone who is not in it, gives 404', async () => {
    fail = 'not_found';
    expect((await POST(request({ topic: TOPIC, seat: seatFor(ROOM, HOST), action: 'mute', identity: USER }))).status).toBe(404);
    expect((await POST(request({ topic: TOPIC, seat: seatFor(ROOM, HOST), action: 'end' }))).status).toBe(404);
  });
});
