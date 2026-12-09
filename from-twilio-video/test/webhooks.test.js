// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';
import { signWebhook } from '@purpleume/server';

const SECRET = 'whsec_test_0123456789abcdef0123456789abcdef';
process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
const { POST } = await import('../api/webhooks.js');
const { toStatusCallback } = await import('../api/_status-callback.js');

let n = 0;
function event(type, data, over = {}) {
  return { id: `evt_test${++n}`, type, created: 1794787200, region: 'global', project: 'prj_test', apiVersion: '2026-11-15', data, ...over };
}
const room = { name: 'support-call', sid: 'rm_01TEST' };
const participant = { sid: 'pa_01TEST', identity: 'user-42', name: 'Aiko' };

function delivery(body, { secret = SECRET, at = Math.floor(Date.now() / 1000), header } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('http://localhost/api/webhooks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'purpleume-signature': header ?? signWebhook(raw, secret, at) },
    body: raw,
  });
}

afterEach(() => vi.restoreAllMocks());

describe('toStatusCallback', () => {
  test('room.started and room.finished', () => {
    expect(toStatusCallback(event('room.started', { room }))).toEqual({
      StatusCallbackEvent: 'room-created',
      RoomName: 'support-call',
      RoomSid: 'rm_01TEST',
      RoomStatus: 'in-progress',
      Timestamp: '2026-11-16T00:00:00.000Z',
      EventId: `evt_test${n}`,
    });
    const ended = toStatusCallback(event('room.finished', { room, usage: { durationSeconds: 754, participantMinutes: 26 } }));
    expect(ended).toMatchObject({ StatusCallbackEvent: 'room-ended', RoomStatus: 'completed', RoomDuration: 754, ParticipantMinutes: 26 });
  });

  test('participants, with how long they stayed and why they left', () => {
    expect(toStatusCallback(event('participant.joined', { room, participant }))).toMatchObject({
      StatusCallbackEvent: 'participant-connected',
      ParticipantIdentity: 'user-42',
      ParticipantSid: 'pa_01TEST',
      ParticipantStatus: 'connected',
    });
    const left = toStatusCallback(event('participant.left', { room, participant, reason: 'kicked', durationSeconds: 61 }));
    expect(left).toMatchObject({ StatusCallbackEvent: 'participant-disconnected', ParticipantStatus: 'disconnected', ParticipantDuration: 61, ParticipantLeftReason: 'kicked' });
  });

  test('tracks: kind, and the source as the track name', () => {
    const track = { sid: 'tr_01TEST', kind: 'video', source: 'screen' };
    expect(toStatusCallback(event('track.published', { room, participant, track }))).toMatchObject({ StatusCallbackEvent: 'track-added', TrackKind: 'video', TrackName: 'screen', TrackSid: 'tr_01TEST' });
    expect(toStatusCallback(event('track.unpublished', { room, participant, track })).StatusCallbackEvent).toBe('track-removed');
  });

  test('events Twilio had no callback for give null; no undefined fields', () => {
    expect(toStatusCallback(event('moderation.flagged', { room }))).toBeNull();
    expect(toStatusCallback(event('webhook.test', { message: 'hi' }))).toBeNull();
    expect(toStatusCallback(event('something.new', {}))).toBeNull();
    expect(Object.values(toStatusCallback(event('room.started', { room })))).not.toContain(undefined);
  });
});

describe('POST /api/webhooks', () => {
  test('a signed delivery reaches the old handler once, even when delivered twice', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const body = event('participant.joined', { room, participant });
    expect((await POST(delivery(body))).status).toBe(204);
    expect((await POST(delivery(body))).status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toBe('[status callback] participant-connected support-call user-42');
  });

  test('a bad or old signature, or one made with another secret, is refused with 400', async () => {
    const body = event('room.started', { room });
    expect((await POST(delivery(body, { secret: 'whsec_other_secret_0000000000000000' }))).status).toBe(400);
    expect((await POST(delivery(body, { at: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(400);
    expect((await POST(delivery(body, { header: 't=1,v1=00' }))).status).toBe(400);
    // The body changed after signing: the signature covers the raw bytes.
    const raw = JSON.stringify(body);
    const req = new Request('http://localhost/api/webhooks', { method: 'POST', headers: { 'purpleume-signature': signWebhook(raw, SECRET, Math.floor(Date.now() / 1000)) }, body: JSON.stringify(body, null, 2) });
    expect((await POST(req)).status).toBe(400);
  });

  test('unknown event types are accepted and ignored', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await POST(delivery(event('something.new', {})))).status).toBe(204);
    expect(log).not.toHaveBeenCalled();
  });

  test('without the secret it answers 500 instead of skipping the check', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.PURPLEUME_WEBHOOK_SECRET;
    try {
      expect((await POST(delivery(event('room.started', { room })))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
    }
  });
});
