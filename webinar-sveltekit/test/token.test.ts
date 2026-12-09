import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

import { readValue, sessionValue } from '../src/lib/server/session.ts';
import { join, presenterPasscodeOk, TTL, tokenFor } from '../src/lib/server/webinar.ts';
import { attendee, freshKv, PASSCODE, presenter, ROOM, SECRET, tokens } from './helpers.ts';

describe('join (POST /api/join)', () => {
  test('without a passcode you attend; with the presenter passcode you present', async () => {
    const store = freshKv();
    const a = await join(store, PASSCODE, '192.0.2.1', { name: ' Ann ' });
    expect(a).toMatchObject({ status: 200, body: { role: 'attendee', name: 'Ann' } });
    expect(a.session?.role).toBe('attendee');
    const p = await join(store, PASSCODE, '192.0.2.1', { name: 'Pia', passcode: PASSCODE });
    expect(p.session?.role).toBe('presenter');
    expect((await join(store, PASSCODE, '192.0.2.1', { name: '' })).status).toBe(400);
  });

  test('a wrong passcode is refused, and the eleventh try in ten minutes waits', async () => {
    const store = freshKv();
    for (let i = 0; i < 10; i++) expect((await join(store, PASSCODE, '192.0.2.9', { name: 'X', passcode: 'nope' })).status).toBe(403);
    expect((await join(store, PASSCODE, '192.0.2.9', { name: 'X', passcode: 'nope' })).status).toBe(429);
    expect((await join(store, PASSCODE, '192.0.2.10', { name: 'X', passcode: 'nope' })).status).toBe(403);
  });

  test('nobody presents while the passcode setting is under 12 characters', () => {
    expect(presenterPasscodeOk('short', 'short')).toBe(false);
    expect(presenterPasscodeOk(PASSCODE, PASSCODE)).toBe(true);
  });
});

describe('the session cookie', () => {
  test('reads back what was signed, and refuses a forged, changed or expired value', () => {
    const v = sessionValue(SECRET, presenter, 0);
    expect(readValue(SECRET, v, 1000)).toEqual(presenter);
    expect(readValue(`${SECRET.slice(0, -1)}b`, v, 1000)).toBeNull();
    const forged = Buffer.from(JSON.stringify({ ...attendee, role: 'presenter', exp: 9e9 })).toString('base64url');
    expect(readValue(SECRET, `${forged}.${v.split('.')[1]}`, 1000)).toBeNull();
    expect(readValue(SECRET, v, 13 * 3600 * 1000)).toBeNull();
    expect(readValue(SECRET, undefined)).toBeNull();
  });
});

describe('tokenFor (POST /api/token)', () => {
  test('presenters publish camera, microphone and screen; the role is in the identity', () => {
    const { body } = tokenFor(tokens, ROOM, presenter);
    const { claims } = decodeToken(body.token as string);
    expect(claims).toMatchObject({ room: ROOM, sub: 'presenter-p1', name: 'Pia' });
    expect(claims.grants).toMatchObject({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
    expect(claims.exp - claims.iat).toBe(TTL);
  });

  test('attendees publish nothing and may send messages (questions)', () => {
    const { body } = tokenFor(tokens, ROOM, attendee);
    const { claims } = decodeToken(body.token as string);
    expect(claims.sub).toBe('attendee-a1');
    expect(claims.grants).toMatchObject({ publish: false, subscribe: true, sources: [], message: true });
  });
});
