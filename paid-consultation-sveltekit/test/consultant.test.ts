import assert from 'node:assert/strict';
import { test } from 'vitest';

import { SESSION_SECONDS, isClientId, isSession, newClientId, roleOf, sessionValue } from '../src/lib/server/consultant.ts';
import { PASSCODE } from './secrets.ts';

const T0 = Date.UTC(2030, 0, 1, 9, 0);

test('a session cookie made with the passcode is accepted until it expires', () => {
  const value = sessionValue(PASSCODE, T0);
  assert.equal(isSession(PASSCODE, value, T0), true);
  assert.equal(isSession(PASSCODE, value, T0 + SESSION_SECONDS * 1000 - 1000), true);
  assert.equal(isSession(PASSCODE, value, T0 + SESSION_SECONDS * 1000 + 1000), false);
});

test('a changed passcode, a forged or changed expiry, or no cookie is refused', () => {
  const value = sessionValue(PASSCODE, T0);
  assert.equal(isSession('another-passcode-entirely', value, T0), false);
  const [expires, mac] = value.split('.');
  assert.equal(isSession(PASSCODE, `${Number(expires) + 3600}.${mac}`, T0), false);
  assert.equal(isSession(PASSCODE, `${expires}.forged`, T0), false);
  assert.equal(isSession(PASSCODE, undefined, T0), false);
  assert.equal(isSession(PASSCODE, 'consultant', T0), false);
});

test('client ids are "c-" and a UUID; nothing else is taken from the cookie', () => {
  const id = newClientId();
  assert.equal(isClientId(id), true);
  assert.equal(isClientId(undefined), false);
  assert.equal(isClientId('c-1'), false);
  assert.equal(isClientId('consultant'), false);
});

test('the role comes from ?as= and is consultant or client only', () => {
  assert.equal(roleOf('client'), 'client');
  assert.equal(roleOf('consultant'), 'consultant');
  assert.equal(roleOf('admin'), null);
  assert.equal(roleOf(['client']), null);
  assert.equal(roleOf(undefined), null);
});
