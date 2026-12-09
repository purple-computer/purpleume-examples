import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SILENCE, cameraVerdict, deviceProblem, micVerdict, networkVerdict, rmsLevel, summary } from '../public/precheck.js';

test('getUserMedia errors become a sentence and a fix', () => {
  const denied = deviceProblem({ name: 'NotAllowedError' }, 'camera');
  assert.equal(denied.status, 'fail');
  assert.match(denied.text, /does not let this page use the camera/);
  assert.match(denied.fix, /allow the camera/);
  assert.match(deviceProblem({ name: 'NotFoundError' }, 'microphone').text, /No microphone was found/);
  assert.match(deviceProblem({ name: 'NotReadableError' }, 'camera').text, /busy/);
  assert.match(deviceProblem({ name: 'OverconstrainedError' }, 'camera').fix, /pick another/);
  assert.match(deviceProblem({ name: 'WeirdError' }).text, /WeirdError/);
  assert.match(deviceProblem(undefined).text, /unknown/);
});

test('the camera passes once a picture has a size', () => {
  assert.equal(cameraVerdict(1280, 720).status, 'pass');
  assert.match(cameraVerdict(1280, 720).text, /1280x720/);
  assert.equal(cameraVerdict(0, 0).status, 'warn');
});

test('loudness of a frame of time-domain samples', () => {
  assert.equal(rmsLevel(new Uint8Array(512).fill(128)), 0, 'silence is 128');
  const loud = Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 255 : 1));
  assert.ok(rmsLevel(loud) > 0.95);
  const quiet = Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 131 : 125));
  assert.ok(rmsLevel(quiet) > SILENCE && rmsLevel(quiet) < 0.05);
  assert.equal(rmsLevel(undefined), 0);
});

test('the microphone passes when it heard something', () => {
  assert.equal(micVerdict(0.2).status, 'pass');
  assert.equal(micVerdict(SILENCE).status, 'pass');
  assert.equal(micVerdict(0.001).status, 'warn');
  assert.match(micVerdict(0).fix, /mute switch/);
});

test('the network verdict uses the closest connection point', () => {
  const v = networkVerdict([
    { name: 'London, GB', rttMs: 230, minMs: 228, jitterMs: 2 },
    null,
    { name: 'Tokyo, JP', rttMs: 12.4, minMs: 11, jitterMs: 1 },
  ]);
  assert.equal(v.status, 'pass');
  assert.equal(v.text, 'The network is fine: 12 ms to Tokyo, JP.');
  assert.equal(v.best.name, 'Tokyo, JP');
});

test('no answer fails; far or unsteady warns', () => {
  assert.equal(networkVerdict([null, null]).status, 'fail');
  assert.equal(networkVerdict([]).status, 'fail');
  assert.equal(networkVerdict(undefined).status, 'fail');
  const far = networkVerdict([{ name: 'Johannesburg, ZA', rttMs: 380, minMs: 375, jitterMs: 3 }]);
  assert.equal(far.status, 'warn');
  assert.match(far.text, /Far from/);
  const shaky = networkVerdict([{ name: 'Tokyo, JP', rttMs: 60, minMs: 15, jitterMs: 40 }]);
  assert.equal(shaky.status, 'warn');
  assert.match(shaky.text, /Unsteady/);
});

test('the summary is the worst row, and never stops the join', () => {
  const pass = { status: 'pass', text: '' };
  const warn = { status: 'warn', text: '' };
  const fail = { status: 'fail', text: '' };
  assert.equal(summary({ camera: pass, microphone: pass, network: pass }).status, 'pass');
  assert.equal(summary({ camera: pass, microphone: warn, network: pass }).status, 'warn');
  const s = summary({ camera: fail, microphone: warn, network: pass });
  assert.equal(s.status, 'fail');
  assert.match(s.text, /still join/);
});
