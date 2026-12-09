import { expect, test } from 'vitest';

import { CLINICIAN_COOKIE, cleanName, newVisitId, passcodeMatches, roomOf, seal, unseal, visitOfRoom } from '../src/lib/server/session.ts';
import { API_SECRET } from './secrets.ts';

test('a visit id made here names its room; a made-up or changed id is refused', () => {
  const id = newVisitId(API_SECRET);
  expect(id).toMatch(/^[a-km-np-z2-9]{10}-[0-9a-f]{12}$/);
  const room = roomOf(API_SECRET, id);
  expect(room).toBe(`visit-${id.slice(0, 10)}`);
  expect(visitOfRoom(API_SECRET, room)).toBe(id);
  expect(roomOf(API_SECRET, `${id.slice(0, 10)}-000000000000`)).toBeNull();
  expect(roomOf(API_SECRET.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')), id)).toBeNull();
  expect(roomOf(API_SECRET, 42)).toBeNull();
  expect(visitOfRoom(API_SECRET, 'other-room')).toBeNull();
});

test('a sealed cookie opens only unchanged, for its own name, and before it expires', () => {
  const value = seal(API_SECRET, CLINICIAN_COOKIE, { identity: 'clinician-1', name: 'Clinician' }, 1_000_000);
  expect(unseal(API_SECRET, CLINICIAN_COOKIE, value, 1_000_000)).toMatchObject({ identity: 'clinician-1' });
  expect(unseal(API_SECRET, 'th-patient', value, 1_000_000)).toBeNull();
  expect(unseal(API_SECRET, CLINICIAN_COOKIE, value.replace(/^./, 'x'), 1_000_000)).toBeNull();
  expect(unseal(API_SECRET, CLINICIAN_COOKIE, value, 1_000_000 + 13 * 3600 * 1000)).toBeNull();
  expect(unseal(API_SECRET, CLINICIAN_COOKIE, undefined)).toBeNull();
});

test('the passcode and names', () => {
  expect(passcodeMatches('a passcode of the clinic', 'a passcode of the clinic')).toBe(true);
  expect(passcodeMatches('a passcode of the clinic', 'a passcode of the clinik')).toBe(false);
  expect(passcodeMatches('a passcode of the clinic', undefined)).toBe(false);
  expect(cleanName('  Ana\u0000  Lima​ ')).toBe('Ana Lima');
  expect(cleanName('x'.repeat(80))).toHaveLength(40);
  expect(cleanName(5)).toBe('');
});
