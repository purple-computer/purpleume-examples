import { describe, expect, test } from 'vitest';

import { decode, decodePointer, EMPTY, MAX_PAYLOAD, pack, pageCount, pointerPayload, reduce, splitStroke, type Stroke } from '../src/app/board.ts';

const stroke = (id: string, n = 3, page = 0): Stroke => ({
  id,
  page,
  tool: 'pen',
  color: '#1f2933',
  points: Array.from({ length: n * 2 }, (_, i) => (i * 7) % 1000),
});

describe('board state', () => {
  test('strokes are added once, whatever how often they arrive', () => {
    let b = reduce(EMPTY, { t: 'strokes', s: [stroke('a'), stroke('b')] });
    b = reduce(b, { t: 'strokes', s: [stroke('b'), stroke('c')] });
    expect(b.strokes.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(reduce(b, { t: 'strokes', s: [stroke('a')] })).toBe(b);
  });

  test('clear removes one page; page turns move both sides', () => {
    let b = reduce(EMPTY, { t: 'strokes', s: [stroke('a', 3, 0), stroke('b', 3, 1)] });
    b = reduce(b, { t: 'clear', page: 0 });
    expect(b.strokes.map((s) => s.id)).toEqual(['b']);
    b = reduce(b, { t: 'page', page: 3 });
    expect(b.page).toBe(3);
    expect(pageCount(b)).toBe(4);
  });
});

describe('messages', () => {
  test('a long stroke is cut into pieces that share their end points', () => {
    const long = stroke('long', 700);
    const parts = splitStroke(long);
    expect(parts.length).toBe(3);
    expect(parts.map((p) => p.id)).toEqual(['long.0', 'long.1', 'long.2']);
    expect(parts[0].points.slice(-2)).toEqual(parts[1].points.slice(0, 2));
    expect(parts.reduce((n, p) => n + p.points.length / 2, 0)).toBe(700 + parts.length - 1);
  });

  test('every packed message fits the size limit and decodes back', () => {
    const strokes = [stroke('long', 900), ...Array.from({ length: 40 }, (_, i) => stroke(`s${i}`, 20))];
    const payloads = pack(strokes);
    expect(payloads.length).toBeGreaterThan(1);
    const back = payloads.flatMap((p) => {
      expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(MAX_PAYLOAD);
      const m = decode(p);
      return m?.t === 'strokes' ? m.s : [];
    });
    expect(back.filter((s) => s.id.startsWith('s')).length).toBe(40);
    expect(back.filter((s) => s.id.startsWith('long.')).length).toBe(4);
  });

  test('anything malformed from the other browser is ignored', () => {
    const bad = [
      'nope',
      '{"t":"page","page":-1}',
      '{"t":"page","page":1.5}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"red","points":[1,2]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"laser","color":"#1f2933","points":[1,2]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"#1f2933","points":[1,2,3]}]}',
      '{"t":"strokes","s":[{"id":"x","page":0,"tool":"pen","color":"#1f2933","points":[1,99999]}]}',
      '{"t":"strokes","s":[{"id":"<img>","page":0,"tool":"pen","color":"#1f2933","points":[1,2]}]}',
    ];
    for (const p of bad) expect(decode(p)).toBeNull();
    expect(decode('{"t":"hello"}')).toEqual({ t: 'hello' });
  });

  test('pointer positions are rounded and kept on the board', () => {
    expect(decodePointer(pointerPayload(10.4, 20.6, 2)!)).toEqual({ x: 10, y: 21, page: 2 });
    expect(pointerPayload(-5, 3, 0)).toBeNull();
    expect(decodePointer('{"x":1,"y":1e9,"page":0}')).toBeNull();
  });

});
