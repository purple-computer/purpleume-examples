// @vitest-environment node
import { describe, expect, test } from 'vitest';

const { fromJitsiClaims } = await import('../api/_claims.js');
const { roleOf } = await import('../src/role.ts');

const base = (over = {}, user = {}, features) => ({
  aud: 'jitsi',
  iss: 'my-app',
  sub: 'meet.example.com',
  room: 'team-sync',
  context: { user: { id: 'user-1', name: 'Ana', ...user }, ...(features ? { features } : {}) },
  ...over,
});

describe('fromJitsiClaims', () => {
  test('room, identity, name; screen sharing allowed when the features say nothing', () => {
    expect(fromJitsiClaims(base())).toEqual({
      room: 'team-sync',
      identity: 'user-1',
      name: 'Ana',
      moderator: false,
      metadata: '{"role":"participant"}',
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
      dropped: [],
    });
  });

  test('moderator as "true" or true goes into the metadata', () => {
    for (const moderator of ['true', true]) {
      const r = fromJitsiClaims(base({}, { moderator, avatar: 'https://example.com/a.png' }));
      expect(r.moderator).toBe(true);
      expect(JSON.parse(r.metadata)).toEqual({ role: 'moderator', avatar: 'https://example.com/a.png' });
    }
    expect(fromJitsiClaims(base({}, { moderator: 'false' })).moderator).toBe(false);
  });

  test('screen-sharing "false" removes the screen source', () => {
    expect(fromJitsiClaims(base({}, {}, { 'screen-sharing': 'false' })).grants.sources).toEqual(['camera', 'microphone']);
    expect(fromJitsiClaims(base({}, {}, { 'screen-sharing': true })).grants.sources).toContain('screen');
  });

  test('features that ran on your servers, and the email, are dropped and listed', () => {
    const r = fromJitsiClaims(base({}, { email: 'ana@example.com' }, { recording: 'true', livestreaming: true, transcription: 'false' }));
    expect(r.dropped).toEqual(['features.recording', 'features.livestreaming', 'context.user.email']);
  });

  test('a token for every room ("*"), a bad room or a missing user id throws', () => {
    expect(() => fromJitsiClaims(base({ room: '*' }))).toThrow(/one room/);
    expect(() => fromJitsiClaims(base({ room: 'a b' }))).toThrow(/room/);
    expect(() => fromJitsiClaims(base({}, { id: undefined }))).toThrow(/context.user.id/);
    expect(() => fromJitsiClaims(base({}, { id: 'has space' }))).toThrow(/context.user.id/);
    expect(() => fromJitsiClaims(null)).toThrow();
  });

  test('the page reads the role back from the metadata', () => {
    expect(roleOf('{"role":"moderator"}')).toBe('moderator');
    expect(roleOf('{"role":"participant"}')).toBe('participant');
    expect(roleOf(undefined)).toBe('participant');
    expect(roleOf('not json')).toBe('participant');
  });
});
