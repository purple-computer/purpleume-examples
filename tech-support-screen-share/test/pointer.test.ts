import { describe, expect, test } from 'vitest';

import { contentBox, decodePointer, encodePointer, toFraction } from '../src/pointer';

describe('contentBox', () => {
  test('a wide picture in a tall box has bars above and below', () => {
    expect(contentBox(800, 800, 1600, 900)).toEqual({ left: 0, top: 175, width: 800, height: 450 });
  });
  test('a tall picture in a wide box has bars on the sides', () => {
    expect(contentBox(1000, 500, 500, 500)).toEqual({ left: 250, top: 0, width: 500, height: 500 });
  });
  test('no size yet: null', () => {
    expect(contentBox(800, 450, 0, 0)).toBeNull();
  });
});

describe('toFraction', () => {
  const box = contentBox(800, 800, 1600, 900);
  test('a click on the picture, as fractions of it', () => {
    expect(toFraction(400, 400, box)).toEqual({ x: 0.5, y: 0.5 });
    expect(toFraction(0, 175, box)).toEqual({ x: 0, y: 0 });
    expect(toFraction(200, 512.5, box)).toEqual({ x: 0.25, y: 0.75 });
  });
  test('a click on a bar: null', () => {
    expect(toFraction(400, 100, box)).toBeNull();
    expect(toFraction(400, 700, box)).toBeNull();
    expect(toFraction(1, 1, null)).toBeNull();
  });
});

describe('pointer messages', () => {
  const agent = { identity: 'agent-1' };
  test('round trip from an agent', () => {
    expect(decodePointer(encodePointer({ x: 0.25, y: 0.75 }), agent)).toEqual({ x: 0.25, y: 0.75 });
  });
  test('only agents may point', () => {
    expect(decodePointer(encodePointer({ x: 0.5, y: 0.5 }), { identity: 'customer-1' })).toBeNull();
    expect(decodePointer(encodePointer({ x: 0.5, y: 0.5 }), undefined)).toBeNull();
  });
  test('bad payloads are dropped', () => {
    for (const p of ['', 'not json', 'null', '{"x":2,"y":0.5}', '{"x":"0.5","y":0.5}', '{"x":0.5}']) expect(decodePointer(p, agent)).toBeNull();
  });
});
