import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MODES, audioConstraints, describeSettings, microphones, notApplied } from '../public/constraints.js';

test('voice turns the three kinds of processing on, music turns them off', () => {
  assert.deepEqual(audioConstraints('voice'), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  assert.deepEqual(audioConstraints('music'), { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  assert.throws(() => audioConstraints('karaoke'), /unknown mode/);
  assert.ok(Object.isFrozen(MODES.voice));
});

test('a chosen microphone is asked for exactly, so the browser does not fall back to another', () => {
  assert.deepEqual(audioConstraints('music', 'abc').deviceId, { exact: 'abc' });
  assert.equal('deviceId' in audioConstraints('music', ''), false);
});

test('the settings line says what the browser applied', () => {
  assert.equal(
    describeSettings({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000, channelCount: 1 }),
    'echo cancellation off, noise suppression off, auto gain off, 48 kHz, mono',
  );
  assert.equal(describeSettings({ echoCancellation: true, channelCount: 2 }), 'echo cancellation on, 2 channels');
  assert.equal(describeSettings({}), 'the browser did not report its settings');
});

test('settings the browser did not apply are named; unreported ones are not', () => {
  assert.deepEqual(notApplied('music', { echoCancellation: true, noiseSuppression: false }), ['echo cancellation']);
  assert.deepEqual(notApplied('voice', { echoCancellation: true, noiseSuppression: true, autoGainControl: true }), []);
  assert.deepEqual(notApplied('music', {}), []);
});

test('the picker lists microphones only, with a label before permission too', () => {
  const list = microphones([
    { kind: 'videoinput', deviceId: 'cam', label: 'Camera' },
    { kind: 'audioinput', deviceId: 'default', label: '' },
    { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers' },
    { kind: 'audioinput', deviceId: 'usb', label: 'USB interface' },
  ]);
  assert.deepEqual(list, [
    { deviceId: 'default', label: 'Microphone 1' },
    { deviceId: 'usb', label: 'USB interface' },
  ]);
});
