// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';
import { signWebhook } from '@purpleume/server';

const SECRET = 'whsec_test_0123456789abcdef0123456789abcdef';
process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
const { POST } = await import('../api/webhooks.js');
const { toChimeDetail } = await import('../api/_events.js');

let n = 0;
function event(type, data, over = {}) {
  return { id: `evt_test${++n}`, type, created: 1794787200, region: 'global', project: 'prj_test', apiVersion: '2026-11-15', data, ...over };
}
const room = { name: 'weekly-review', sid: 'rm_01TEST' };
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

describe('toChimeDetail', () => {
  test('meetings start and end', () => {
    expect(toChimeDetail(event('room.started', { room }))).toEqual({
      eventType: 'chime:MeetingStarted',
      timestamp: 1794787200000,
      meetingId: 'rm_01TEST',
      externalMeetingId: 'weekly-review',
      eventId: `evt_test${n}`,
    });
    expect(toChimeDetail(event('room.finished', { room, usage: { durationSeconds: 754 } }))).toMatchObject({ eventType: 'chime:MeetingEnded', durationSeconds: 754 });
  });

  test('attendees: joined, left, and dropped when the connection stopped answering', () => {
    expect(toChimeDetail(event('participant.joined', { room, participant }))).toMatchObject({ eventType: 'chime:AttendeeJoined', attendeeId: 'pa_01TEST', externalUserId: 'user-42' });
    expect(toChimeDetail(event('participant.left', { room, participant, reason: 'left' }))).toMatchObject({ eventType: 'chime:AttendeeLeft', reason: 'left' });
    expect(toChimeDetail(event('participant.left', { room, participant, reason: 'timeout' })).eventType).toBe('chime:AttendeeDropped');
    expect(toChimeDetail(event('participant.left', { room, participant, reason: 'kicked' })).eventType).toBe('chime:AttendeeLeft');
  });

  test('camera and screen tracks; the microphone had no event', () => {
    const t = (source) => ({ room, participant, track: { sid: 'tr_1', kind: source === 'microphone' ? 'audio' : 'video', source } });
    expect(toChimeDetail(event('track.published', t('camera'))).eventType).toBe('chime:AttendeeVideoStarted');
    expect(toChimeDetail(event('track.unpublished', t('camera'))).eventType).toBe('chime:AttendeeVideoStopped');
    expect(toChimeDetail(event('track.published', t('screen'))).eventType).toBe('chime:AttendeeContentJoined');
    expect(toChimeDetail(event('track.unpublished', t('screen'))).eventType).toBe('chime:AttendeeContentLeft');
    expect(toChimeDetail(event('track.published', t('microphone')))).toBeNull();
  });

  test('events without a Chime counterpart give null; no undefined fields', () => {
    expect(toChimeDetail(event('moderation.flagged', { room }))).toBeNull();
    expect(toChimeDetail(event('webhook.test', { message: 'hi' }))).toBeNull();
    expect(toChimeDetail(event('something.new', {}))).toBeNull();
    expect(Object.values(toChimeDetail(event('room.started', { room })))).not.toContain(undefined);
  });
});

describe('POST /api/webhooks', () => {
  test('a signed delivery reaches the old handler once, even when delivered twice', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const body = event('participant.joined', { room, participant });
    expect((await POST(delivery(body))).status).toBe(204);
    expect((await POST(delivery(body))).status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toBe('[meeting event] chime:AttendeeJoined weekly-review user-42');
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
