import { PurpleumeError } from '@purpleume/rtc';
import { expect, test } from 'vitest';

import { sendWithRetry } from '../src/lib/visit-call.svelte.ts';
import { call, describeError } from '../src/lib/describe.ts';

/** An error as the SDK throws it (its constructor is not public). */
const sdkError = (code: string, message: string) => Object.assign(Object.create(PurpleumeError.prototype), { name: 'PurpleumeError', code, message }) as PurpleumeError;

test('the first chat line is sent again while the message channel is still opening', async () => {
  let calls = 0;
  await sendWithRetry(async () => {
    calls++;
    if (calls < 3) throw sdkError('not_connected', 'messages are not open yet');
  }, 4, 1);
  expect(calls).toBe(3);
  await expect(sendWithRetry(async () => { throw sdkError('forbidden', 'no'); }, 4, 1)).rejects.toThrow('no');
});

test('errors become messages', () => {
  expect(describeError(sdkError('device_permission_denied', 'x'))).toContain('Allow the camera');
  expect(describeError(new Error('this visit has ended'))).toBe('this visit has ended');
});

test("a route's JSON error is thrown as it is", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'this visit has ended' }), { status: 410 });
  try {
    await expect(call('POST', '/api/visits/x/token')).rejects.toThrow('this visit has ended');
  } finally {
    globalThis.fetch = real;
  }
});
