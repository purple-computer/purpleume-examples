import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AppStateLog, BACKGROUND_WINDOW_MS, endScreenFor, reconnectedText, reconnectingText } from '../src/connection.ts';

test('the banner names the attempt and the delay', () => {
  assert.equal(reconnectingText(2, 480, false), 'Connection lost. Reconnecting, attempt 2 (after 480 ms)...');
  assert.match(reconnectingText(1, 300, true), /^The app was in the background\. Reconnecting, attempt 1/);
});

test('the line tells a resumed session from a new one', () => {
  assert.match(reconnectedText(true), /did not notice/);
  assert.match(reconnectedText(false), /new session/);
});

test('AppState: away, and a short while after coming back, explains a drop', () => {
  const log = new AppStateLog();
  assert.equal(log.explainsDrop(0), false);
  log.change('background', 1_000);
  assert.equal(log.explainsDrop(5_000), true);
  log.change('active', 10_000);
  assert.equal(log.explainsDrop(10_000 + BACKGROUND_WINDOW_MS), true);
  assert.equal(log.explainsDrop(10_001 + BACKGROUND_WINDOW_MS), false);
});

test('AppState: inactive then background keeps the first time away; active alone changes nothing', () => {
  const log = new AppStateLog();
  log.change('active', 0);
  assert.equal(log.explainsDrop(1), false);
  log.change('inactive', 100);
  log.change('background', 200);
  log.change('active', 300);
  assert.equal(log.explainsDrop(400), true);
});

test('reconnect_failed offers Rejoin and the network test', () => {
  const end = endScreenFor('reconnect_failed');
  assert.equal(end.canRejoin, true);
  assert.equal(end.networkTest, true);
});

test('no Rejoin when rejoining cannot work', () => {
  for (const reason of ['unauthorized', 'kicked', 'room_closed', 'replaced'] as const) {
    assert.equal(endScreenFor(reason).canRejoin, false, reason);
  }
  assert.equal(endScreenFor('client_initiated').canRejoin, true);
  assert.equal(endScreenFor('region_at_capacity').canRejoin, true);
});

test('the spending limit wins over the reason', () => {
  const end = endScreenFor('forbidden', { reason: 'spending_limit' });
  assert.match(end.body, /spending limit/);
  assert.equal(end.canRejoin, false);
});

test('a reason without its own screen still says what it was', () => {
  assert.equal(endScreenFor('protocol_error').body, 'Reason: protocol_error.');
});
