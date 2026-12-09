import { expect, test } from 'vitest';

import { identityOf, isVisitorCookie, newVisitorCookie } from '../src/lib/server/identity.ts';
import { API_SECRET } from './secrets.ts';

test('the identity is an HMAC of the cookie value: stable, and it does not give the cookie away', () => {
  const cookie = newVisitorCookie();
  expect(isVisitorCookie(cookie)).toBe(true);
  const id = identityOf(API_SECRET, cookie);
  expect(id).toMatch(/^v-[0-9a-f]{32}$/);
  expect(identityOf(API_SECRET, cookie)).toBe(id);
  expect(id).not.toContain(cookie.slice(2, 10));
  expect(identityOf(API_SECRET, newVisitorCookie())).not.toBe(id);
});

test('only cookie values this application made are accepted', () => {
  for (const v of [undefined, '', 'u-1', 'admin', `u-${'0'.repeat(36)}x`, 'v-0123']) expect(isVisitorCookie(v), String(v)).toBe(false);
});
