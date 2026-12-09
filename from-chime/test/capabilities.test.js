// @vitest-environment node
import { describe, expect, test } from 'vitest';

const { fromChimeAttendee } = await import('../api/_capabilities.js');

describe('fromChimeAttendee', () => {
  test('no capabilities: Chime allowed everything, so does the token', () => {
    expect(fromChimeAttendee({ externalMeetingId: 'weekly-review' })).toEqual({
      room: 'weekly-review',
      grants: { publish: true, subscribe: true, sources: ['microphone', 'camera', 'screen'], message: true },
      dropped: [],
    });
  });

  test('a viewer (Receive everywhere) publishes nothing', () => {
    const { grants, dropped } = fromChimeAttendee({ externalMeetingId: 'm1', capabilities: { Audio: 'Receive', Video: 'Receive', Content: 'Receive' } });
    expect(grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
    expect(dropped).toEqual([]);
  });

  test('Send and SendReceive publish; Content is the screen', () => {
    const { grants } = fromChimeAttendee({ externalMeetingId: 'm1', capabilities: { Audio: 'SendReceive', Video: 'None', Content: 'Send' } });
    expect(grants.sources).toEqual(['microphone', 'screen']);
    expect(grants.publish).toBe(true);
  });

  test('receiving some kinds only becomes receiving all, and says so', () => {
    const { grants, dropped } = fromChimeAttendee({ externalMeetingId: 'm1', capabilities: { Audio: 'SendReceive', Video: 'Send', Content: 'None' } });
    expect(grants.subscribe).toBe(true);
    expect(dropped).toEqual(['capabilities: receive by kind (subscribes to all)']);
  });

  test('receiving nothing at all is subscribe: false', () => {
    const { grants, dropped } = fromChimeAttendee({ externalMeetingId: 'm1', capabilities: { Audio: 'Send', Video: 'Send', Content: 'None' } });
    expect(grants).toMatchObject({ publish: true, subscribe: false, sources: ['microphone', 'camera'] });
    expect(dropped).toEqual([]);
  });

  test('MediaRegion is dropped: the token is for global', () => {
    expect(fromChimeAttendee({ externalMeetingId: 'm1', mediaRegion: 'eu-central-1' }).dropped).toEqual(['mediaRegion: eu-central-1']);
  });

  test('a meeting id that cannot be a room name, or an unknown capability, throws', () => {
    expect(() => fromChimeAttendee({})).toThrow(/externalMeetingId/);
    expect(() => fromChimeAttendee({ externalMeetingId: 'has space' })).toThrow(/externalMeetingId/);
    expect(() => fromChimeAttendee({ externalMeetingId: 'x'.repeat(129) })).toThrow(/externalMeetingId/);
    expect(() => fromChimeAttendee({ externalMeetingId: 'm1', capabilities: { Video: 'Both' } })).toThrow(/capabilities.Video/);
  });
});
