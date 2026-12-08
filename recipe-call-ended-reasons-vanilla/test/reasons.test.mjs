import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOPIC, endNote, endScreen, leftNotice } from '../public/reasons.js';

test('removed: no Rejoin, and the finer reason picks the sentence', () => {
  const kicked = endScreen({ reason: 'kicked', error: { code: 'forbidden', reason: 'kicked' } });
  assert.equal(kicked.title, 'You were removed from the call');
  assert.equal(kicked.rejoin, false);
  assert.match(endScreen({ reason: 'kicked', error: { reason: 'moderation' } }).detail, /moderation/);
  assert.match(endScreen({ reason: 'kicked', error: { reason: 'banned' } }).detail, /cannot join/);
});

test('your server\'s sentence replaces the default one', () => {
  const s = endScreen({ reason: 'kicked' }, 'Please keep your camera on next time.');
  assert.equal(s.detail, 'Please keep your camera on next time.');
  assert.equal(s.rejoin, false);
});

test('Rejoin only where joining again can work', () => {
  for (const reason of ['client_initiated', 'reconnect_failed', 'unauthorized', 'region_at_capacity']) {
    assert.equal(endScreen({ reason }).rejoin, true, reason);
  }
  for (const reason of ['kicked', 'room_closed', 'replaced', 'forbidden']) {
    assert.equal(endScreen({ reason }).rejoin, false, reason);
  }
  assert.equal(endScreen({ reason: 'room_closed' }).title, 'The call has ended');
  assert.match(endScreen({ reason: 'forbidden', error: { reason: 'spending_limit' } }).detail, /spending_limit/);
});

test('a reason this page does not know still gets a screen', () => {
  const s = endScreen({ reason: 'protocol_error' });
  assert.equal(s.title, 'The call ended');
  assert.match(s.detail, /protocol_error/);
});

test('only your server\'s messages on the topic count as a sentence', () => {
  const payload = JSON.stringify({ text: ' Thanks, see you next week. ' });
  assert.equal(endNote({ topic: TOPIC, payload }), 'Thanks, see you next week.');
  assert.equal(endNote({ topic: TOPIC, payload, from: { sid: 'pa_1', identity: 'guest-x' } }), null);
  assert.equal(endNote({ topic: 'chat', payload }), null);
  assert.equal(endNote({ topic: TOPIC, payload: 'not json' }), null);
  assert.equal(endNote({ topic: TOPIC, payload: '{"text":""}' }), null);
  assert.equal(endNote({ topic: TOPIC, payload: JSON.stringify({ text: 'x'.repeat(400) }) }).length, 300);
});

test('a line when someone else leaves', () => {
  assert.equal(leftNotice('Ana', 'left'), 'Ana left');
  assert.equal(leftNotice('Ana', 'kicked'), 'Ana was removed');
  assert.equal(leftNotice('Ana', 'timeout'), 'Ana lost their connection');
  assert.equal(leftNotice('Ana', undefined), 'Ana left');
  assert.equal(leftNotice('Ana', 'new_reason'), 'Ana left');
});
