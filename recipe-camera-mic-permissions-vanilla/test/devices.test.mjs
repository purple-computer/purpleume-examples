import { test } from 'node:test';
import assert from 'node:assert/strict';

import { kindOf, explain, permissionStates, checkDevices, optionsOf, joinPlan } from '../public/devices.js';

// Stand-ins for the browser: a DOMException-like error, tracks and streams.
const fail = (name) => Object.assign(new Error(name), { name });
const track = (kind) => ({ kind, stopped: false, stop() { this.stopped = true; } });
class FakeStream {
  constructor(tracks) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
}
globalThis.MediaStream ??= FakeStream;

/** A navigator.mediaDevices that has the given devices, or fails with `error`. */
function devices({ camera = true, microphone = true, error } = {}) {
  const calls = [];
  return {
    calls,
    async getUserMedia(c) {
      calls.push(c);
      if (error) throw fail(error);
      if ((c.video && !camera) || (c.audio && !microphone)) throw fail('NotFoundError');
      return new FakeStream([...(c.audio ? [track('audio')] : []), ...(c.video ? [track('video')] : [])]);
    },
  };
}

test('getUserMedia errors and SDK codes map to the same kinds', () => {
  assert.equal(kindOf(fail('NotAllowedError')), 'denied');
  assert.equal(kindOf(fail('NotFoundError')), 'not_found');
  assert.equal(kindOf(fail('NotReadableError')), 'in_use');
  assert.equal(kindOf(fail('OverconstrainedError')), 'constraints');
  assert.equal(kindOf(fail('TypeError')), 'insecure');
  assert.equal(kindOf({ name: 'PurpleumeError', code: 'device_permission_denied' }), 'denied');
  assert.equal(kindOf({ name: 'PurpleumeError', code: 'device_not_found' }), 'not_found');
  assert.equal(kindOf({ name: 'PurpleumeError', code: 'device_in_use' }), 'in_use');
  assert.equal(kindOf(undefined), 'unknown');
});

test('every kind has a sentence that names the device', () => {
  for (const kind of ['denied', 'not_found', 'in_use', 'constraints', 'unknown']) {
    assert.match(explain(kind, 'camera'), /camera/);
  }
  assert.match(explain('denied'), /address bar/);
  assert.match(explain('insecure'), /https/);
});

test('both devices present: one prompt, both tracks', async () => {
  const md = devices();
  const r = await checkDevices(md);
  assert.equal(md.calls.length, 1);
  assert.deepEqual([r.camera, r.microphone, r.errors], [true, true, {}]);
  assert.equal(r.stream.getTracks().length, 2);
});

test('no camera: falls back to the microphone alone', async () => {
  const r = await checkDevices(devices({ camera: false }));
  assert.equal(r.camera, false);
  assert.equal(r.microphone, true);
  assert.deepEqual(r.errors, { camera: 'not_found' });
  assert.deepEqual(r.stream.getTracks().map((t) => t.kind), ['audio']);
  assert.equal(joinPlan(r), 'Join with microphone only');
});

test('neither device: no stream, join as a listener', async () => {
  const r = await checkDevices(devices({ camera: false, microphone: false }));
  assert.equal(r.stream, null);
  assert.deepEqual(r.errors, { camera: 'not_found', microphone: 'not_found' });
  assert.equal(joinPlan(r), 'Join as a listener');
});

test('denied or in use: no second prompt, the same kind for both', async () => {
  for (const [error, kind] of [['NotAllowedError', 'denied'], ['NotReadableError', 'in_use']]) {
    const md = devices({ error });
    const r = await checkDevices(md);
    assert.equal(md.calls.length, 1, error);
    assert.deepEqual(r.errors, { camera: kind, microphone: kind });
  }
});

test('a chosen device is asked for exactly', async () => {
  const md = devices();
  await checkDevices(md, { cameraId: 'cam-2', microphoneId: 'mic-1' });
  assert.deepEqual(md.calls[0], { video: { deviceId: { exact: 'cam-2' } }, audio: { deviceId: { exact: 'mic-1' } } });
});

test('no mediaDevices (an http:// page): says so without throwing', async () => {
  const r = await checkDevices(undefined);
  assert.deepEqual(r.errors, { camera: 'insecure', microphone: 'insecure' });
});

test('permission states, where the browser knows them', async () => {
  const permissions = {
    async query({ name }) {
      if (name === 'camera') return { state: 'denied' };
      throw new TypeError('not a permission name here');
    },
  };
  assert.deepEqual(await permissionStates(permissions), { camera: 'denied', microphone: 'unknown' });
  assert.deepEqual(await permissionStates(undefined), { camera: 'unknown', microphone: 'unknown' });
});

test('device menus: labels, or a number before access is allowed', () => {
  const list = [
    { kind: 'videoinput', deviceId: 'a', label: 'FaceTime HD' },
    { kind: 'audioinput', deviceId: 'b', label: '' },
    { kind: 'audiooutput', deviceId: 'c', label: 'Speakers' },
    { kind: 'videoinput', deviceId: '', label: '' },
  ];
  assert.deepEqual(optionsOf(list, 'videoinput'), [{ value: 'a', label: 'FaceTime HD' }]);
  assert.deepEqual(optionsOf(list, 'audioinput'), [{ value: 'b', label: 'Microphone 1' }]);
});
