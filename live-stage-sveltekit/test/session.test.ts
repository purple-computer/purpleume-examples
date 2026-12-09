import { expect, test } from 'vitest';

import { HOST_SESSION_SECONDS, checkPasscode, cleanName, hostCookie, isHostCookie, isViewerId, newViewerId } from '../src/lib/server/session.ts';
import { API_SECRET } from './secrets.ts';

const PASSCODE = 'a passcode of the host';

test('the host cookie is accepted until it expires, and only with the same passcode and secret', () => {
  const now = Date.UTC(2026, 11, 9);
  const value = hostCookie(API_SECRET, PASSCODE, now);
  expect(isHostCookie(API_SECRET, PASSCODE, value, now)).toBe(true);
  expect(isHostCookie(API_SECRET, PASSCODE, value, now + (HOST_SESSION_SECONDS - 1) * 1000)).toBe(true);
  expect(isHostCookie(API_SECRET, PASSCODE, value, now + (HOST_SESSION_SECONDS + 1) * 1000)).toBe(false);
  // A new passcode signs every host out.
  expect(isHostCookie(API_SECRET, 'another passcode here', value, now)).toBe(false);
  expect(isHostCookie(API_SECRET.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')), PASSCODE, value, now)).toBe(false);
});

test('a forged or changed host cookie is refused', () => {
  const now = Date.now();
  const [expires, mac] = hostCookie(API_SECRET, PASSCODE, now).split('.');
  expect(isHostCookie(API_SECRET, PASSCODE, `${Number(expires) + 3600}.${mac}`, now)).toBe(false);
  for (const bad of [undefined, '', 'x', `${expires}.`, `.${mac}`, `abc.${mac}`]) expect(isHostCookie(API_SECRET, PASSCODE, bad, now)).toBe(false);
});

test('the passcode must be set and at least 12 characters', () => {
  expect(checkPasscode('')).toMatch(/Set HOST_PASSCODE/);
  expect(checkPasscode('short')).toMatch(/at least 12/);
  expect(checkPasscode(PASSCODE)).toBeNull();
});

test('viewer ids are the ones this application makes', () => {
  expect(isViewerId(newViewerId())).toBe(true);
  for (const bad of ['host', 'studio', 'v-1', `${newViewerId()}.stage-12345678`, 42, null]) expect(isViewerId(bad)).toBe(false);
});

test('names are one line of at most 40 characters', () => {
  expect(cleanName('  Ann \n Lee\u0000‮ ')).toBe('Ann Lee');
  expect(cleanName('x'.repeat(60))).toHaveLength(40);
  expect(cleanName(7)).toBe('');
});
