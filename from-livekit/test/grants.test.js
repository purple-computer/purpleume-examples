// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { fromVideoGrant, ttlSeconds } from '../api/_grants.js';

describe('fromVideoGrant', () => {
  test('renames the fields of a LiveKit VideoGrant', () => {
    const out = fromVideoGrant({
      roomJoin: true,
      room: 'standup',
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources: ['camera', 'microphone', 'screen_share'],
    });
    expect(out).toEqual({
      room: 'standup',
      grants: { publish: true, subscribe: true, message: true, sources: ['camera', 'microphone', 'screen'] },
      dropped: [],
    });
  });

  test('fields LiveKit leaves out are allowed, and written out', () => {
    expect(fromVideoGrant({ roomJoin: true, room: 'r' }).grants).toEqual({ publish: true, subscribe: true, message: true });
  });

  test('a viewer: canPublish and canPublishData false', () => {
    const { grants } = fromVideoGrant({ roomJoin: true, room: 'r', canPublish: false, canPublishData: false });
    expect(grants.publish).toBe(false);
    expect(grants.message).toBe(false);
    expect(grants.subscribe).toBe(true);
  });

  test('TrackSource enum numbers and upper case work too', () => {
    const { grants } = fromVideoGrant({ roomJoin: true, room: 'r', canPublishSources: [1, 2, 'SCREEN_SHARE'] });
    expect(grants.sources).toEqual(['camera', 'microphone', 'screen']);
  });

  test('an empty source list stays empty: nothing may be published', () => {
    expect(fromVideoGrant({ roomJoin: true, room: 'r', canPublishSources: [] }).grants.sources).toEqual([]);
  });

  test('reports what has no place in a purpleUMe token', () => {
    const { grants, dropped } = fromVideoGrant({
      roomJoin: true,
      room: 'r',
      roomAdmin: true,
      roomRecord: true,
      hidden: true,
      canUpdateOwnMetadata: true,
      canPublishSources: ['camera', 'screen_share_audio', 4],
    });
    expect(grants.sources).toEqual(['camera']);
    expect(dropped).toEqual([
      'canPublishSources: screen_share_audio',
      'canPublishSources: screen_share_audio',
      'roomAdmin',
      'roomRecord',
      'hidden',
      'canUpdateOwnMetadata',
    ]);
  });

  test('a grant without roomJoin or a room is refused', () => {
    expect(() => fromVideoGrant({ room: 'r' })).toThrow(/roomJoin/);
    expect(() => fromVideoGrant({ roomJoin: true })).toThrow(/room/);
    expect(() => fromVideoGrant({ roomList: true })).toThrow();
    expect(() => fromVideoGrant(undefined)).toThrow();
  });
});

describe('ttlSeconds', () => {
  test('LiveKit ttl strings and numbers', () => {
    expect(ttlSeconds('10m')).toBe(600);
    expect(ttlSeconds('2h')).toBe(7200);
    expect(ttlSeconds('90')).toBe(90);
    expect(ttlSeconds(300)).toBe(300);
    expect(() => ttlSeconds('soon')).toThrow();
  });
});
