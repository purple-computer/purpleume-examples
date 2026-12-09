import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPushToTalk, isTyping } from '../public/ptt.js';

function setup() {
  const calls = [];
  return { ptt: createPushToTalk((open) => calls.push(open)), calls };
}

test('hold to open, release to close', () => {
  const { ptt, calls } = setup();
  assert.equal(ptt.open, false);
  ptt.press('key');
  assert.equal(ptt.open, true);
  ptt.release('key');
  assert.deepEqual(calls, [true, false]);
});

test('two holds: the microphone closes only when both are released', () => {
  const { ptt, calls } = setup();
  ptt.press('key');
  ptt.press('pointer');
  ptt.release('key');
  assert.equal(ptt.open, true);
  ptt.release('pointer');
  assert.deepEqual(calls, [true, false]);
});

test('repeated presses of the same hold change nothing', () => {
  const { ptt, calls } = setup();
  ptt.press('key');
  ptt.press('key');
  ptt.press('key');
  ptt.release('key');
  ptt.release('key');
  assert.deepEqual(calls, [true, false]);
});

test('the lock keeps it open through holds and through losing the focus', () => {
  const { ptt, calls } = setup();
  assert.equal(ptt.toggleLock(), true);
  ptt.press('key');
  ptt.release('key');
  ptt.releaseAll();
  assert.equal(ptt.open, true);
  assert.equal(ptt.toggleLock(), false);
  assert.deepEqual(calls, [true, false]);
});

test('losing the focus lets go of a held key', () => {
  const { ptt, calls } = setup();
  ptt.press('key');
  ptt.releaseAll();
  assert.equal(ptt.open, false);
  // The key-up that arrives later is harmless.
  ptt.release('key');
  assert.deepEqual(calls, [true, false]);
});

test('reset closes without calling setOpen (the call is over)', () => {
  const { ptt, calls } = setup();
  ptt.toggleLock();
  ptt.reset();
  assert.equal(ptt.open, false);
  assert.equal(ptt.locked, false);
  assert.deepEqual(calls, [true]);
});

test('typing in a field does not count as push to talk', () => {
  assert.equal(isTyping({ tagName: 'INPUT' }), true);
  assert.equal(isTyping({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTyping({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTyping({ tagName: 'BODY' }), false);
  assert.equal(isTyping({ tagName: 'BUTTON' }), false);
  assert.equal(isTyping(null), false);
});
