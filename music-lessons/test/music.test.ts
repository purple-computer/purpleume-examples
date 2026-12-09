import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appliedProcessing, captureOptions, HANDS_IDENTITY, layout, rttAdvice, statsLine } from '../lib/music';

test('Music mode turns the voice processing off; voice mode leaves it on', () => {
  assert.deepEqual(captureOptions(true, 'usb-1'), { deviceId: 'usb-1', echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  assert.deepEqual(captureOptions(false), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  assert.equal(appliedProcessing({ echoCancellation: false, noiseSuppression: false }), 'echo cancellation off, noise suppression off, automatic gain not reported');
});

test('round-trip advice and the stats line', () => {
  assert.equal(rttAdvice(40).level, 'good');
  assert.equal(rttAdvice(150).level, 'fair');
  assert.equal(rttAdvice(320).level, 'poor');
  assert.equal(statsLine({ rttMs: 42.4, packetLoss: 0.012, bitrateUp: 640000, bitrateDown: 1200000 }), 'round trip 42 ms, packet loss 1.2%, sending 640 kbps, receiving 1200 kbps');
  assert.equal(statsLine({ rttMs: null, packetLoss: null, bitrateUp: 0, bitrateDown: 0 }), 'round trip -, packet loss -, sending 0 kbps, receiving 0 kbps');
});

test('the student sees the hands large and the face small, and can swap', () => {
  const people = [
    { identity: 'student', isLocal: true },
    { identity: 'teacher', isLocal: false },
    { identity: HANDS_IDENTITY, isLocal: false },
  ];
  const ids = (l: ReturnType<typeof layout<(typeof people)[number]>>) => [l.large?.identity, l.small.map((p) => p.identity)];
  assert.deepEqual(ids(layout('student', people, HANDS_IDENTITY)), [HANDS_IDENTITY, ['teacher', 'student']]);
  assert.deepEqual(ids(layout('student', people, HANDS_IDENTITY, true)), ['teacher', [HANDS_IDENTITY, 'student']]);
  // No phone: the teacher's face is large.
  assert.deepEqual(ids(layout('student', people.slice(0, 2), HANDS_IDENTITY)), ['teacher', ['student']]);
  // The teacher sees the student large.
  const teacherView = [{ identity: 'teacher', isLocal: true }, ...people.filter((p) => p.identity !== 'teacher').map((p) => ({ ...p, isLocal: false }))];
  assert.deepEqual(ids(layout('teacher', teacherView, HANDS_IDENTITY)), ['student', ['teacher', HANDS_IDENTITY]]);
});
