// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { isValidRoom } from '@purpleume/server';

import { ROLE_GRANTS, channelForRoom, identityForUid, roomForChannel } from '../api/_agora.js';
import { roleOf } from '../src/roles.ts';

describe('roomForChannel', () => {
  test('plain channel names stay as they are', () => {
    expect(roomForChannel('friday-live')).toBe('friday-live');
    expect(roomForChannel('Room.1:A')).toBe('Room.1:A');
  });

  test('spaces, punctuation, "_" and non-ASCII become _ and hex, and come back', () => {
    for (const ch of ['Friday Live!', 'a_b', 'a_20b', 'ライブ', '#{}~|^']) {
      const room = roomForChannel(ch);
      expect(isValidRoom(room)).toBe(true);
      expect(channelForRoom(room)).toBe(ch);
    }
    expect(roomForChannel('Friday Live!')).toBe('Friday_20Live_21');
    // "a_b" and "a b" are different channels and get different rooms.
    expect(roomForChannel('a_b')).not.toBe(roomForChannel('a b'));
  });

  test('Agora limits: 1 to 64 bytes', () => {
    expect(() => roomForChannel('')).toThrow();
    expect(() => roomForChannel('x'.repeat(65))).toThrow();
    expect(() => roomForChannel(undefined)).toThrow();
    expect(isValidRoom(roomForChannel('x'.repeat(64)))).toBe(true);
  });
});

describe('identityForUid', () => {
  test('keeps the uid inside the identity, picks one for 0', () => {
    expect(identityForUid(1234567)).toBe('uid-1234567');
    expect(identityForUid(0)).toMatch(/^uid-\d{1,10}$/);
    expect(identityForUid()).toMatch(/^uid-\d{1,10}$/);
    expect(() => identityForUid(-1)).toThrow();
    expect(() => identityForUid(2 ** 32)).toThrow();
    expect(() => identityForUid(1.5)).toThrow();
  });
});

describe('roles', () => {
  test('host publishes camera and microphone; audience only receives', () => {
    expect(ROLE_GRANTS.host).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(ROLE_GRANTS.audience).toEqual({ publish: false, subscribe: true, message: false });
  });

  test('roleOf reads the metadata and ignores anything else', () => {
    expect(roleOf('{"role":"host"}')).toBe('host');
    expect(roleOf('{"role":"audience"}')).toBe('audience');
    expect(roleOf('{"role":"admin"}')).toBeUndefined();
    expect(roleOf('not json')).toBeUndefined();
    expect(roleOf(undefined)).toBeUndefined();
  });
});
