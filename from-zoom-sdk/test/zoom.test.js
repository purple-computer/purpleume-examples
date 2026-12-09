// @vitest-environment node
import { describe, expect, test } from 'vitest';

const { fromZoomSignature, roomForTopic } = await import('../api/_zoom.js');

const base = { app_key: 'k', version: 1, tpc: 'weekly-review', role_type: 0, user_identity: 'user-42', iat: 1, exp: 7201 };

describe('fromZoomSignature', () => {
  test('a participant: the topic is the room, the user_identity the identity', () => {
    expect(fromZoomSignature(base)).toEqual({
      room: 'weekly-review',
      identity: 'user-42',
      host: false,
      metadata: '{"role":"participant"}',
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
      dropped: [],
    });
  });

  test('role_type 1 is the host, said in the metadata', () => {
    const r = fromZoomSignature({ ...base, role_type: 1 });
    expect(r.host).toBe(true);
    expect(r.metadata).toBe('{"role":"host"}');
    // The host's rights are on your server; the grants are the same as everyone's.
    expect(r.grants).toEqual(fromZoomSignature(base).grants);
  });

  test('a topic that is not a room name becomes zoom- and a hash, the same each time', () => {
    const r = fromZoomSignature({ ...base, tpc: 'Weekly review: design' });
    expect(r.room).toMatch(/^zoom-[0-9a-f]{32}$/);
    expect(r.room).toBe(roomForTopic('Weekly review: design'));
    expect(r.room).not.toBe(roomForTopic('Weekly review: Design'));
    expect(r.dropped).toEqual([`tpc: renamed to ${r.room}`]);
    expect(roomForTopic('x'.repeat(200))).toMatch(/^zoom-/);
  });

  test('options Zoom ran for you are listed as dropped', () => {
    const r = fromZoomSignature({ ...base, session_key: 'abc', cloud_recording_option: 1, geo_regions: 'US,JP' });
    expect(r.dropped).toEqual(['cloud_recording_option', 'geo_regions', 'session_key']);
  });

  test('a missing topic, a bad identity or an unknown role throws', () => {
    expect(() => fromZoomSignature({ ...base, tpc: '' })).toThrow(/tpc/);
    expect(() => fromZoomSignature({ ...base, tpc: undefined })).toThrow(/tpc/);
    expect(() => fromZoomSignature({ ...base, user_identity: 'has space' })).toThrow(/user_identity/);
    expect(() => fromZoomSignature({ ...base, user_identity: undefined })).toThrow(/user_identity/);
    expect(() => fromZoomSignature({ ...base, role_type: 2 })).toThrow(/role_type/);
    expect(() => fromZoomSignature(null)).toThrow(/tpc/);
  });
});
