import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canChoose, flipLabel, otherFacing, parseRoutes } from '../src/devices.ts';

test('the flip goes to the other lens, and the button says where', () => {
  assert.equal(otherFacing('user'), 'environment');
  assert.equal(otherFacing('environment'), 'user');
  assert.equal(flipLabel('user'), 'Back camera');
  assert.equal(flipLabel('environment'), 'Front camera');
});

test('the outputs from the JSON string, in a fixed order', () => {
  const r = parseRoutes({ availableAudioDeviceList: '["BLUETOOTH","SPEAKER_PHONE","EARPIECE"]', selectedAudioDevice: 'BLUETOOTH' });
  assert.deepEqual(r, { available: ['EARPIECE', 'SPEAKER_PHONE', 'BLUETOOTH'], current: 'BLUETOOTH' });
  assert.equal(canChoose(r), true);
});

test('the current output is listed even when missing from the list', () => {
  assert.deepEqual(parseRoutes({ availableAudioDeviceList: '[]', selectedAudioDevice: 'SPEAKER_PHONE' }), {
    available: ['SPEAKER_PHONE'],
    current: 'SPEAKER_PHONE',
  });
});

test('unknown names, an array instead of a string, and bad data', () => {
  assert.deepEqual(parseRoutes({ availableAudioDeviceList: ['NONE', 'WIRED_HEADSET', 'SPEAKER_PHONE'], selectedAudioDevice: 'NONE' }), {
    available: ['SPEAKER_PHONE', 'WIRED_HEADSET'],
    current: undefined,
  });
  assert.deepEqual(parseRoutes({ availableAudioDeviceList: 'not json' }), { available: [], current: undefined });
  assert.deepEqual(parseRoutes(null), { available: [], current: undefined });
  assert.equal(canChoose(parseRoutes({ availableAudioDeviceList: '["SPEAKER_PHONE"]' })), false);
});
