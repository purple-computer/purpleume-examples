// The board's logic, without a browser: node --test test/
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { decode, decodePointer, EMPTY, MAX_PAYLOAD, pack, pageCount, pointerPayload, reduce, splitStroke } from '../lessons/static/lessons/board.js';

const stroke = (id, n = 3, page = 0) => ({
  id,
  page,
  tool: 'pen',
  color: '#1f2933',
  points: Array.from({ length: n * 2 }, (_, i) => (i * 7) % 1000),
});

describe('board state', () => {
  test('strokes are added once, however often they arrive', () => {
    let b = reduce(EMPTY, { t: 'strokes', s: [stroke('a'), stroke('b')] });
    b = reduce(b, { t: 'strokes', s: [stroke('b'), stroke('c')] });
    assert.deepEqual(b.strokes.map((s) => s.id), ['a', 'b', 'c']);
    assert.equal(reduce(b, { t: 'strokes', s: [stroke('a')] }), b);
  });

  test('clear removes one page; page turns move both sides', () => {
    let b = reduce(EMPTY, { t: 'strokes', s: [stroke('a', 3, 0), stroke('b', 3, 1)] });
    b = reduce(b, { t: 'clear', page: 0 });
    assert.deepEqual(b.strokes.map((s) => s.id), ['b']);
    b = reduce(b, { t: 'page', page: 3 });
    assert.equal(b.page, 3);
    assert.equal(pageCount(b), 4);
  });

  test('a hello leaves the board as it is', () => {
    const b = reduce(EMPTY, { t: 'strokes', s: [stroke('a')] });
    assert.equal(reduce(b, { t: 'hello' }), b);
  });
});

describe('messages', () => {
  test('a long stroke is cut into pieces that share their end points', () => {
    const parts = splitStroke(stroke('long', 700));
    assert.equal(parts.length, 3);
    assert.deepEqual(parts.map((p) => p.id), ['long.0', 'long.1', 'long.2']);
    assert.deepEqual(parts[0].points.slice(-2), parts[1].points.slice(0, 2));
    assert.equal(parts.reduce((n, p) => n + p.points.length / 2, 0), 700 + parts.length - 1);
  });

  test('every packed message fits the size limit and decodes back', () => {
    const strokes = [stroke('long', 900), ...Array.from({ length: 40 }, (_, i) => stroke(`s${i}`, 20))];
    const payloads = pack(strokes);
    assert.ok(payloads.length > 1);
    const back = payloads.flatMap((p) => {
      assert.ok(new TextEncoder().encode(p).length <= MAX_PAYLOAD);
      const m = decode(p);
      return m?.t === 'strokes' ? m.s : [];
    });
    assert.equal(back.filter((s) => s.id.startsWith('s')).length, 40);
    assert.equal(back.filter((s) => s.id.startsWith('long.')).length, 4);
  });

  test('anything malformed from the other browser is ignored', () => {
    const bad = [
      'nope',
      '{"t":"page","page":-1}',
      '{"t":"page","page":1.5}',
      '{"t":"page","page":50}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"red","points":[1,2]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"laser","color":"#1f2933","points":[1,2]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"#1f2933","points":[1,2,3]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"#1f2933","points":[1,99999]}]}',
      '{"t":"strokes","s":[{"id":"<img>","page":0,"tool":"pen","color":"#1f2933","points":[1,2]}]}',
    ];
    for (const p of bad) assert.equal(decode(p), null, p);
    assert.deepEqual(decode('{"t":"hello"}'), { t: 'hello' });
  });

  test('pointer positions are rounded and kept on the board', () => {
    assert.deepEqual(decodePointer(pointerPayload(10.4, 20.6, 2)), { x: 10, y: 21, page: 2 });
    assert.equal(pointerPayload(-5, 3, 0), null);
    assert.equal(decodePointer('{"x":1,"y":1e9,"page":0}'), null);
  });
});
