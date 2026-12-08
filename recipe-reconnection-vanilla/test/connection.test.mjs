import { test } from 'node:test';
import assert from 'node:assert/strict';

import { reconnectingText, reconnectedText, endScreen } from '../public/connection.js';

test('the banner shows the attempt and the wait before it', () => {
  assert.equal(reconnectingText({ attempt: 1, delayMs: 300 }), 'Connection lost. Reconnecting, attempt 1 (after 300 ms)...');
  assert.equal(reconnectingText({ attempt: 4, delayMs: 2400 }), 'Connection lost. Reconnecting, attempt 4 (after 2.4 s)...');
});

test('resumed or a new session', () => {
  assert.match(reconnectedText({ resumed: true }), /where it was/);
  assert.match(reconnectedText({ resumed: false }), /new session/);
});

test('Rejoin only where joining again can work', () => {
  assert.equal(endScreen({ reason: 'reconnect_failed' }).rejoin, true);
  assert.equal(endScreen({ reason: 'reconnect_failed' }).networkTest, true);
  assert.equal(endScreen({ reason: 'client_initiated' }).rejoin, true);
  for (const reason of ['kicked', 'room_closed', 'replaced', 'forbidden']) {
    assert.equal(endScreen({ reason }).rejoin, false, reason);
  }
});

test('forbidden tells the finer reason when the server gave one', () => {
  assert.match(endScreen({ reason: 'forbidden', error: { reason: 'banned' } }).detail, /banned/);
  assert.equal(endScreen({ reason: 'forbidden' }).detail, '');
});

test('a reason this page does not know still gets a screen', () => {
  const s = endScreen({ reason: 'something_new' });
  assert.equal(s.title, 'The call ended');
  assert.match(s.detail, /something_new/);
});
