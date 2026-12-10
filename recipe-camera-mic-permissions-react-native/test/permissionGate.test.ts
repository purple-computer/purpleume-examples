import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide, deviceError, explain, sourcesFor } from '../src/permissionGate.ts';

test('before asking, both read denied: explain and ask', () => {
  assert.deepEqual(decide('denied', 'denied', false), { gate: 'ask', cameraBlocked: false, noCamera: false });
});

test('both allowed: join with both', () => {
  const s = decide('granted', 'granted', true);
  assert.equal(s.gate, 'ready');
  assert.deepEqual(sourcesFor(s), ['camera', 'microphone']);
  assert.equal(decide('limited', 'granted', true).gate, 'ready');
});

test('the camera refused once (Android): the microphone only, and the camera can be asked again', () => {
  const s = decide('denied', 'granted', true);
  assert.deepEqual(s, { gate: 'microphoneOnly', cameraBlocked: false, noCamera: false });
  assert.deepEqual(sourcesFor(s), ['microphone']);
  assert.match(explain(s), /Join without it, or allow it/);
});

test('the camera refused for good: the microphone only, with the settings for the camera', () => {
  const s = decide('blocked', 'granted', true);
  assert.deepEqual(s, { gate: 'microphoneOnly', cameraBlocked: true, noCamera: false });
  assert.match(explain(s), /settings/);
});

test('no camera on the device: the microphone only, without a button for the camera', () => {
  const s = decide('unavailable', 'granted', true);
  assert.equal(s.gate, 'microphoneOnly');
  assert.equal(s.noCamera, true);
  assert.match(explain(s), /not available/);
});

test('the microphone refused once: ask again; for good: the settings', () => {
  assert.equal(decide('granted', 'denied', true).gate, 'askAgain');
  assert.equal(decide('denied', 'denied', true).gate, 'askAgain');
  assert.equal(decide('granted', 'blocked', true).gate, 'openSettings');
  assert.deepEqual(decide('blocked', 'blocked', true), { gate: 'openSettings', cameraBlocked: true, noCamera: false });
  assert.deepEqual(sourcesFor(decide('granted', 'blocked', true)), []);
});

test('device errors in words, others left to the caller', () => {
  assert.equal(deviceError('device_not_found', 'camera'), 'No camera found on this device.');
  assert.equal(deviceError('device_in_use', 'camera'), 'Another app is using the camera.');
  assert.match(deviceError('device_permission_denied', 'microphone')!, /Allow it in the settings/);
  assert.equal(deviceError('timeout', 'camera'), undefined);
});
