import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BackgroundCamera, initialsOf, ownButton, tileState } from '../src/tileState.ts';

const on = { muted: false };
const off = { muted: true };

test('a tile: badge and initials from the publications', () => {
  assert.deepEqual(tileState('Ada Lovelace', on, on), {
    micOff: false,
    cameraOff: false,
    initials: 'AL',
    label: 'Ada Lovelace, microphone on, camera on',
  });
  const muted = tileState('Ada', off, off);
  assert.equal(muted.micOff, true);
  assert.equal(muted.cameraOff, true);
  assert.equal(muted.label, 'Ada, microphone off, camera off');
});

test('nothing published, or the video not received yet, reads as off', () => {
  const none = tileState('Ada', undefined, undefined);
  assert.equal(none.micOff, true);
  assert.equal(none.cameraOff, true);
  assert.equal(tileState('Ada', on, on, false).cameraOff, true);
});

test('initials: two words at most, any script, never empty', () => {
  assert.equal(initialsOf('ada'), 'A');
  assert.equal(initialsOf('  grace  brewster hopper '), 'GB');
  assert.equal(initialsOf('山田 太郎'), '山太');
  assert.equal(initialsOf('   '), '?');
});

test('your button: on, off, and muted by the host', () => {
  assert.deepEqual(ownButton('microphone', false, false), { label: 'Turn microphone off', canToggle: true });
  assert.deepEqual(ownButton('camera', true, false), { label: 'Turn camera on', canToggle: true });
  assert.deepEqual(ownButton('microphone', true, true), { label: 'Host muted your microphone', canToggle: false });
});

test('background: only a camera that was on is muted, and only it comes back', () => {
  const bg = new BackgroundCamera();
  assert.equal(bg.toBackground({ mutedByPublisher: false }), true);
  assert.equal(bg.toForeground(), true);
  // Already off by the person's choice: left alone both ways.
  assert.equal(bg.toBackground({ mutedByPublisher: true }), false);
  assert.equal(bg.toForeground(), false);
  // No camera at all.
  assert.equal(bg.toBackground(undefined), false);
  assert.equal(bg.toForeground(), false);
  // A second return does nothing.
  bg.toBackground({ mutedByPublisher: false });
  bg.toForeground();
  assert.equal(bg.toForeground(), false);
});
