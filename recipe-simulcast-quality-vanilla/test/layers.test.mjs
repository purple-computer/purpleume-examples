import { test } from 'node:test';
import assert from 'node:assert/strict';

import { QUALITIES, layerOf, stateOf, overlayText, layersText, rate } from '../public/layers.js';

// What a 1280x720 camera publishes: three layers, lowest first.
const three = [
  { rid: 'q', width: 320, height: 180 },
  { rid: 'h', width: 640, height: 360 },
  { rid: 'f', width: 1280, height: 720 },
];

test('the menu offers what setQuality takes, auto first', () => {
  assert.deepEqual([...QUALITIES], ['auto', 'high', 'medium', 'low']);
});

test('the received height picks the nearest layer', () => {
  assert.deepEqual(layerOf(720, three), { rid: 'f', name: 'full', top: true });
  assert.deepEqual(layerOf(360, three), { rid: 'h', name: 'half', top: false });
  assert.deepEqual(layerOf(180, three), { rid: 'q', name: 'quarter', top: false });
  // The encoder scaled the top layer down a little: still the top layer.
  assert.equal(layerOf(640, three).rid, 'f');
  assert.equal(layerOf(0, three), null, 'no frame yet');
});

test('a track sent as one encoding has no layers to choose from', () => {
  assert.deepEqual(layerOf(720, undefined), { rid: null, name: 'single encoding', top: true });
  assert.equal(stateOf({ paused: false, layer: layerOf(720, undefined) }), 'top');
});

test('the overlay colour: top, lower, paused, waiting', () => {
  assert.equal(stateOf({ paused: false, layer: layerOf(720, three) }), 'top');
  assert.equal(stateOf({ paused: false, layer: layerOf(180, three) }), 'lower');
  assert.equal(stateOf({ paused: true, layer: layerOf(720, three) }), 'paused');
  assert.equal(stateOf({ paused: false, layer: null }), 'waiting');
});

test('the overlay text says what arrives and what was asked for', () => {
  assert.equal(overlayText({ width: 640, height: 360, layer: layerOf(360, three), quality: 'medium', paused: false }), '640×360 · half layer · asked: medium');
  assert.equal(overlayText({ width: 0, height: 0, layer: null, quality: 'auto', paused: false }), 'Waiting for video · asked: auto');
  assert.match(overlayText({ width: 640, height: 360, layer: null, quality: 'auto', paused: true }), /^Paused/);
});

test('the publisher sees its own layers', () => {
  assert.equal(layersText(three), 'q 320×180, h 640×360, f 1280×720');
  assert.equal(layersText(undefined), 'one encoding (no simulcast)');
});

test('bitrates read as kbit/s or Mbit/s', () => {
  assert.equal(rate(350_000), '350 kbit/s');
  assert.equal(rate(1_250_000), '1.3 Mbit/s');
  assert.equal(rate(NaN), '-');
});
