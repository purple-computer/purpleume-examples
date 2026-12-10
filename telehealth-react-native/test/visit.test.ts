import assert from 'node:assert/strict';
import { test } from 'node:test';

import { afterDisconnect, checkInError, keepPolling, sendWithRetry, visitIdFrom, WAIT_LIMIT_MS } from '../src/visit.ts';

const ID = '0123456789abcdef01234567';

test('the visit id from the link the clinic sent, or the id alone', () => {
  assert.equal(visitIdFrom(`https://clinic.example/visit/${ID}`), ID);
  assert.equal(visitIdFrom(` http://localhost:3000/visit/${ID}?from=sms `), ID);
  assert.equal(visitIdFrom(ID.toUpperCase()), ID);
  assert.equal(visitIdFrom('https://clinic.example/visit/123'), '');
  assert.equal(visitIdFrom('hello'), '');
});

test('the waiting room stops asking after an hour', () => {
  assert.equal(keepPolling(0, WAIT_LIMIT_MS - 1), true);
  assert.equal(keepPolling(0, WAIT_LIMIT_MS), false);
});

test('a chat line is sent again while the message channel is still opening', async () => {
  let calls = 0;
  const notYet = Object.assign(new Error('not connected'), { code: 'not_connected' });
  await sendWithRetry(
    async () => {
      if (++calls < 3) throw notYet;
    },
    (err) => (err as { code?: string }).code,
    { sleep: async () => undefined },
  );
  assert.equal(calls, 3);
});

test('other errors, and too many tries, are not retried', async () => {
  let calls = 0;
  const forbidden = Object.assign(new Error('forbidden'), { code: 'forbidden' });
  await assert.rejects(
    sendWithRetry(
      async () => {
        calls++;
        throw forbidden;
      },
      (err) => (err as { code?: string }).code,
      { sleep: async () => undefined },
    ),
    /forbidden/,
  );
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(
    sendWithRetry(
      async () => {
        calls++;
        throw Object.assign(new Error('not connected'), { code: 'not_connected' });
      },
      (err) => (err as { code?: string }).code,
      { tries: 3, sleep: async () => undefined },
    ),
  );
  assert.equal(calls, 3);
});

test('the end of a visit, and words for check-in errors', () => {
  assert.deepEqual(afterDisconnect('room_closed'), { over: true, note: 'The visit has ended.' });
  assert.equal(afterDisconnect('reconnect_failed').over, false);
  assert.match(checkInError(404, 'no such visit'), /no visit with this link/);
  assert.match(checkInError(409, 'x'), /Someone else/);
  assert.equal(checkInError(500, 'boom'), 'boom');
});
