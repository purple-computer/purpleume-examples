// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { fromMeetingTokenProperties } from '../api/_meeting.js';

const now = 1_800_000_000;

describe('fromMeetingTokenProperties', () => {
  test('room_name, user_id, user_name and exp become room, identity, name and ttl', () => {
    const t = fromMeetingTokenProperties({ room_name: 'team-sync', user_id: 'u-42', user_name: 'Aiko', exp: now + 900 }, { now });
    expect(t.mint).toEqual({
      room: 'team-sync',
      identity: 'u-42',
      name: 'Aiko',
      ttl: 900,
      grants: { publish: true, subscribe: true, message: true, sources: ['camera', 'microphone', 'screen'] },
    });
    expect(t.owner).toBe(false);
    expect(t.join).toEqual({ video: true, audio: true });
    expect(t.dropped).toEqual([]);
  });

  test('without user_id the identity comes from the caller; without exp, 10 minutes; at most a day', () => {
    expect(fromMeetingTokenProperties({ room_name: 'r' }, { identity: 'user-x' }).mint).toMatchObject({ identity: 'user-x', ttl: 600 });
    expect(fromMeetingTokenProperties({ room_name: 'r', exp: now + 7 * 86_400 }, { now }).mint.ttl).toBe(86_400);
    expect(() => fromMeetingTokenProperties({ room_name: 'r', exp: now + 30 }, { now })).toThrow(/minute/);
  });

  test('is_owner and canAdmin make an owner, without extra grants', () => {
    for (const p of [{ is_owner: true }, { permissions: { canAdmin: true } }, { permissions: { canAdmin: ['participants'] } }]) {
      const t = fromMeetingTokenProperties({ room_name: 'r', ...p });
      expect(t.owner).toBe(true);
      expect(t.mint.grants).toEqual({ publish: true, subscribe: true, message: true, sources: ['camera', 'microphone', 'screen'] });
    }
    expect(fromMeetingTokenProperties({ room_name: 'r', permissions: { canAdmin: [] } }).owner).toBe(false);
  });

  test('enable_screenshare false and permissions.canSend', () => {
    expect(fromMeetingTokenProperties({ room_name: 'r', enable_screenshare: false }).mint.grants.sources).toEqual(['camera', 'microphone']);
    const t = fromMeetingTokenProperties({ room_name: 'r', permissions: { canSend: ['audio', 'screenVideo', 'screenAudio'] } });
    expect(t.mint.grants.sources).toEqual(['microphone', 'screen']);
    expect(t.dropped).toEqual(['permissions.canSend: screenAudio']);
    const viewer = fromMeetingTokenProperties({ room_name: 'r', permissions: { canSend: false } });
    expect(viewer.mint.grants).toEqual({ publish: false, subscribe: true, message: true });
  });

  test('start_video_off and start_audio_off go to the page', () => {
    expect(fromMeetingTokenProperties({ room_name: 'r', start_video_off: true, start_audio_off: true }).join).toEqual({ video: false, audio: false });
  });

  test('nbf is returned; what has no place is listed', () => {
    const t = fromMeetingTokenProperties({ room_name: 'r', nbf: now + 60, eject_at_token_exp: true, enable_recording: 'cloud', permissions: { hasPresence: false } });
    expect(t.notBefore).toBe(now + 60);
    expect(t.dropped).toEqual(['eject_at_token_exp', 'permissions.hasPresence', 'enable_recording']);
  });

  test('a token without room_name is refused', () => {
    expect(() => fromMeetingTokenProperties({ user_name: 'x' })).toThrow(/room_name/);
    expect(() => fromMeetingTokenProperties(undefined)).toThrow();
  });
});
