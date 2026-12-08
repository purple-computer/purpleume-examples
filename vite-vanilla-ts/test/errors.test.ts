import { expect, test } from 'vitest';

import { PurpleumeError } from '@purpleume/rtc';

import { describe as describeError } from '../src/errors.ts';

// PurpleumeError has no public constructor: the SDK makes them. A plain object
// with its prototype is enough for instanceof and the code.
function sdkError(code: string, extra: Record<string, unknown> = {}): PurpleumeError {
  return Object.assign(Object.create(PurpleumeError.prototype), { code, message: code, ...extra }) as PurpleumeError;
}

test('errors are narrowed by code', () => {
  expect(describeError(sdkError('device_permission_denied'))).toMatch(/Allow the camera/);
  expect(describeError(sdkError('limit_exceeded', { limit: 'room_participants' }))).toBe('This room is full.');
  expect(describeError(sdkError('unauthorized'))).toMatch(/PURPLEUME_API_SECRET/);
  expect(describeError(sdkError('rate_limited'))).toBe('rate_limited: rate_limited');
  expect(describeError(new Error('token: HTTP 500'))).toBe('token: HTTP 500');
});
