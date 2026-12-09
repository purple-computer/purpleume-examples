// @vitest-environment node
import { describe, expect, test } from 'vitest';

const { fromMediasoupPeer, SOURCES } = await import('../api/_mediasoup.js');

describe('fromMediasoupPeer', () => {
  test('a peer that produced mic, webcam and screen, consumed and used data channels', () => {
    expect(fromMediasoupPeer({ roomId: 'team-sync', produce: ['mic', 'webcam', 'screen'], consume: true, dataChannel: true })).toEqual({
      room: 'team-sync',
      grants: { publish: true, subscribe: true, sources: ['microphone', 'camera', 'screen'], message: true },
      dropped: [],
    });
  });

  test('a viewer that only consumed publishes nothing', () => {
    const { grants } = fromMediasoupPeer({ roomId: 'r1', produce: [], consume: true, dataChannel: false });
    expect(grants).toEqual({ publish: false, subscribe: true, sources: [], message: false });
  });

  test('defaults: no producers, consumes, data channels on', () => {
    expect(fromMediasoupPeer({ roomId: 'r1' }).grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
  });

  test('a producer-only peer (no receive transport) has subscribe false; repeats are merged', () => {
    const { grants } = fromMediasoupPeer({ roomId: 'r1', produce: ['webcam', 'mic', 'webcam'], consume: false });
    expect(grants).toMatchObject({ publish: true, subscribe: false, sources: ['camera', 'microphone'] });
  });

  test('transport and codec choices are dropped and named', () => {
    expect(fromMediasoupPeer({ roomId: 'r1', forceTcp: true, preferredCodec: 'video/H264' }).dropped).toEqual(['forceTcp', 'preferredCodec: video/H264']);
  });

  test('a room id that cannot be a room name, or an unknown source, throws', () => {
    expect(() => fromMediasoupPeer({})).toThrow(/roomId/);
    expect(() => fromMediasoupPeer({ roomId: 'has space' })).toThrow(/roomId/);
    expect(() => fromMediasoupPeer({ roomId: 'x'.repeat(129) })).toThrow(/roomId/);
    expect(() => fromMediasoupPeer({ roomId: 'r1', produce: ['audio'] })).toThrow(/produce: audio/);
    expect(() => fromMediasoupPeer({ roomId: 'r1', produce: ['toString'] })).toThrow(/produce/);
    expect(() => fromMediasoupPeer({ roomId: 'r1', produce: 'mic' })).toThrow(/produce/);
    expect(Object.keys(SOURCES)).toEqual(['mic', 'webcam', 'screen']);
  });
});
