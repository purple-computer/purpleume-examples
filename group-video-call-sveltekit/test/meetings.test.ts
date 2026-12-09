import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { newMeetingId, roomOf } from '../src/lib/server/meetings.ts';
import { seal, unseal, type Attendee } from '../src/lib/server/session.ts';
import { cleanName, passcodeMatches } from '../src/lib/server/text.ts';
import { meetingToken, TTL } from '../src/lib/server/tokens.ts';
import { API_SECRET } from './secrets.ts';

const tokens = new AccessToken({ apiSecret: API_SECRET });

test('a meeting id made by the server names a room; a changed or made-up one does not', () => {
  const id = newMeetingId(API_SECRET);
  expect(roomOf(API_SECRET, id)).toMatch(/^meet-[a-z0-9]{10}$/);
  expect(roomOf(API_SECRET, newMeetingId(API_SECRET))).not.toBe(roomOf(API_SECRET, id));
  const [random, tag] = id.split('-') as [string, string];
  const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
  expect(roomOf(API_SECRET, `${other}-${tag}`)).toBeNull();
  // Made with another API key: not a meeting of this server.
  expect(roomOf(`${API_SECRET.slice(0, -1)}A`, id)).toBeNull();
  for (const bad of ['', 'meet', `${random}-000000000000`, random, 42, null]) expect(roomOf(API_SECRET, bad)).toBeNull();
});

test('the token is for the meeting room, with the identity from the cookie, ten minutes and camera, microphone and screen', () => {
  const id = newMeetingId(API_SECRET);
  const attendee: Attendee = { meeting: id, identity: 'u-0f8e6a4c-2b1d-4c3e-9f70-1a2b3c4d5e6f', name: 'Ana' };
  const { status, body } = meetingToken(tokens, API_SECRET, id, attendee);
  expect(status).toBe(200);
  const { claims } = decodeToken(body.token!);
  expect(claims.room).toBe(roomOf(API_SECRET, id));
  expect(claims.sub).toBe(attendee.identity);
  expect(claims.name).toBe('Ana');
  expect(claims.exp - claims.iat).toBe(TTL);
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
});

test('no token for a made-up meeting, without the cookie, or with the cookie of another meeting', () => {
  const id = newMeetingId(API_SECRET);
  const other = newMeetingId(API_SECRET);
  expect(meetingToken(tokens, API_SECRET, 'x', { meeting: 'x', identity: 'u-1', name: 'x' }).status).toBe(404);
  expect(meetingToken(tokens, API_SECRET, id, null).status).toBe(401);
  expect(meetingToken(tokens, API_SECRET, id, { meeting: other, identity: 'u-1', name: 'Bo' })).toEqual({ status: 403, body: { error: 'enter your name for this meeting' } });
});

test('the cookie: changed, forged or expired is no session', () => {
  const attendee: Attendee = { meeting: 'm', identity: 'u-1', name: 'Ana' };
  const value = seal(API_SECRET, attendee, 1_000_000);
  expect(unseal<Attendee>(API_SECRET, value, 1_000_000)).toMatchObject(attendee);
  expect(unseal(API_SECRET, `${value.split('.')[0]}.forged`, 1_000_000)).toBeNull();
  expect(unseal(API_SECRET, value.replace(/^./, (c) => (c === 'e' ? 'f' : 'e')), 1_000_000)).toBeNull();
  expect(unseal(API_SECRET, value, 1_000_000 + 13 * 3600 * 1000)).toBeNull();
  expect(unseal(API_SECRET, undefined)).toBeNull();
});

test('names and the passcode', () => {
  expect(cleanName('  Ana\u0000 ')).toBe('Ana');
  expect(cleanName('x'.repeat(50))).toHaveLength(40);
  expect(cleanName(42)).toBe('');
  expect(passcodeMatches('host passcode for tests', 'host passcode for tests')).toBe(true);
  expect(passcodeMatches('host passcode for tests', 'host passcode')).toBe(false);
  expect(passcodeMatches('host passcode for tests', undefined)).toBe(false);
});
