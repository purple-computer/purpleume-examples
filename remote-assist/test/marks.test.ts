import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrowLines, circleBox, contentRect, MARK_MS, Marks, parseMark, type Mark } from '../src/marks.ts';

const arrow: Mark = { id: 1, kind: 'arrow', x1: 0.1, y1: 0.5, x2: 0.5, y2: 0.5, aspect: 0.5625 };

test('a mark from a message: arrows, circles and clear', () => {
  assert.deepEqual(parseMark(JSON.stringify(arrow)), arrow);
  assert.deepEqual(parseMark('{"id":2,"kind":"circle","x":0.5,"y":0.5,"r":0.1,"aspect":1.5}'), { id: 2, kind: 'circle', x: 0.5, y: 0.5, r: 0.1, aspect: 1.5 });
  assert.equal(parseMark('{"kind":"clear"}'), 'clear');
});

test('anything else is dropped', () => {
  assert.equal(parseMark('not json'), undefined);
  assert.equal(parseMark('null'), undefined);
  assert.equal(parseMark(JSON.stringify({ ...arrow, x2: 1.5 })), undefined);
  assert.equal(parseMark(JSON.stringify({ ...arrow, x2: '0.5' })), undefined);
  assert.equal(parseMark(JSON.stringify({ ...arrow, aspect: 0 })), undefined);
  assert.equal(parseMark(JSON.stringify({ ...arrow, id: 'x' })), undefined);
  assert.equal(parseMark('{"id":2,"kind":"circle","x":0.5,"y":0.5,"r":2,"aspect":1}'), undefined);
  assert.equal(parseMark('{"id":2,"kind":"square","x":0.5,"y":0.5,"aspect":1}'), undefined);
});

test('the frame fitted in the view, with bars on the sides or above and below', () => {
  // A portrait frame (9:16) in a wide view: bars left and right.
  assert.deepEqual(contentRect(400, 320, 0.5625), { x: 110, y: 0, w: 180, h: 320 });
  // A landscape frame (16:9) in a tall view: bars above and below.
  assert.deepEqual(contentRect(360, 640, 16 / 9), { x: 0, y: 218.75, w: 360, h: 202.5 });
});

test('an arrow becomes a shaft and two head strokes at its end', () => {
  const rect = { x: 0, y: 0, w: 200, h: 400 };
  const [shaft, w1, w2] = arrowLines(arrow as never, rect);
  assert.deepEqual(shaft, { cx: 60, cy: 200, length: 80, angle: 0 });
  // The head strokes start at the tip (100, 200) and point back.
  for (const w of [w1, w2]) {
    assert.ok(Math.abs(w.length - 28) < 1e-9);
    assert.ok(w.cx < 100);
  }
  assert.ok(Math.abs(Math.abs(w1.angle) - 150) < 1e-9);
});

test('a circle box; the radius is a fraction of the frame width', () => {
  assert.deepEqual(circleBox({ id: 1, kind: 'circle', x: 0.5, y: 0.25, r: 0.1, aspect: 1 }, { x: 10, y: 20, w: 200, h: 400 }), {
    x: 90,
    y: 100,
    w: 40,
    h: 40,
  });
});

test('marks fade, a clear empties them, and the latest one is the newest', () => {
  const m = new Marks();
  m.apply(arrow, 0);
  m.apply({ ...arrow, id: 2 }, 1000);
  assert.equal(m.latest(1000)?.id, 2);
  assert.equal(m.current(MARK_MS + 1).length, 1);
  m.apply('clear', 2000);
  assert.deepEqual(m.current(2000), []);
  assert.equal(m.latest(2000), undefined);
});
