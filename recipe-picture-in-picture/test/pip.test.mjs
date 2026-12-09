import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickFeatured, pipKind, popOutLabel, windowSize } from '../public/pip.js';

test('Document Picture-in-Picture first, then video picture-in-picture, then none', () => {
  assert.equal(pipKind({ documentPictureInPicture: { requestWindow() {} }, document: { pictureInPictureEnabled: true } }), 'document');
  assert.equal(pipKind({ document: { pictureInPictureEnabled: true } }), 'video');
  assert.equal(pipKind({ document: { pictureInPictureEnabled: false } }), 'none');
  assert.equal(pipKind({ documentPictureInPicture: {}, document: {} }), 'none', 'an object without requestWindow does not count');
  assert.equal(pipKind(undefined), 'none');
});

test('the pinned person floats while they have video, else the first with video', () => {
  const people = [
    { identity: 'guest-a', hasVideo: false },
    { identity: 'guest-b', hasVideo: true },
    { identity: 'guest-c', hasVideo: true },
  ];
  assert.equal(pickFeatured(people, null), 'guest-b');
  assert.equal(pickFeatured(people, 'guest-c'), 'guest-c');
  assert.equal(pickFeatured(people, 'guest-a'), 'guest-b', 'a pinned person without video gives way');
  assert.equal(pickFeatured(people, 'guest-gone'), 'guest-b');
  assert.equal(pickFeatured([], null), null);
  assert.equal(pickFeatured(undefined, 'x'), null);
});

test('the floating window follows the picture, with room for the buttons', () => {
  assert.deepEqual(windowSize(1280, 720), { width: 360, height: 251 });
  assert.deepEqual(windowSize(640, 480), { width: 360, height: 318 });
  assert.deepEqual(windowSize(0, 0), { width: 360, height: 251 }, 'no picture yet: 16:9');
  assert.deepEqual(windowSize(1280, 720, { max: 480, controls: 0 }), { width: 480, height: 270 });
});

test('the button says what it will do', () => {
  assert.equal(popOutLabel('document', false), 'Pop out');
  assert.equal(popOutLabel('video', true), 'Back to the tab');
  assert.match(popOutLabel('none', false), /not available/);
});
