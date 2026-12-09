import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MIME_TYPES, TOPIC, cell, fileName, fit, noticePayload, pickMimeType, readNotice } from '../public/recorder.js';

test('picks the first type the browser can record, or lets it choose', () => {
  assert.equal(pickMimeType(() => true), MIME_TYPES[0]);
  assert.equal(pickMimeType((t) => t.startsWith('video/mp4')), 'video/mp4;codecs=avc1,mp4a.40.2', 'Safari');
  assert.equal(pickMimeType((t) => t === 'video/webm'), 'video/webm');
  assert.equal(pickMimeType(() => false), '');
});

test('the file name has the start time and the right extension', () => {
  const at = new Date('2026-12-09T08:05:03.120Z');
  assert.equal(fileName(at, 'video/webm;codecs=vp9,opus'), 'call-2026-12-09-08-05-03.webm');
  assert.equal(fileName(at, 'video/mp4'), 'call-2026-12-09-08-05-03.mp4');
});

test('the grid: one video fills the canvas, four make two by two, five make three columns', () => {
  assert.deepEqual(cell(0, 1, 1280, 720), { x: 0, y: 0, w: 1280, h: 720 });
  assert.deepEqual(cell(3, 4, 1280, 720), { x: 640, y: 360, w: 640, h: 360 });
  assert.deepEqual(cell(4, 5, 1200, 720), { x: 400, y: 360, w: 400, h: 360 });
  assert.deepEqual(cell(1, 2, 1280, 720), { x: 640, y: 0, w: 640, h: 720 });
});

test('a video keeps its shape inside its cell, centred', () => {
  // 4:3 into a 16:9 cell: pillarbox.
  assert.deepEqual(fit(640, 480, { x: 0, y: 0, w: 1280, h: 720 }), { x: 160, y: 0, w: 960, h: 720 });
  // 16:9 into a tall cell: letterbox.
  assert.deepEqual(fit(1280, 720, { x: 640, y: 0, w: 640, h: 720 }), { x: 640, y: 180, w: 640, h: 360 });
});

test('the recording notice: only on its topic, only true or false', () => {
  assert.equal(readNotice({ topic: TOPIC, payload: noticePayload(true) }), true);
  assert.equal(readNotice({ topic: TOPIC, payload: noticePayload(false) }), false);
  assert.equal(readNotice({ topic: 'chat', payload: noticePayload(true) }), undefined);
  assert.equal(readNotice({ topic: TOPIC, payload: 'nope' }), undefined);
  assert.equal(readNotice({ topic: TOPIC, payload: '{"recording":"yes"}' }), undefined);
});
