import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOPIC, chooseStage, readSpotlight, spotlightPayload } from '../public/stage.js';

const tile = (identity, source, order, extra = {}) => ({ key: `${identity}:${source}`, identity, source, order, isLocal: false, live: true, ...extra });
const me = tile('me', 'camera', 0, { isLocal: true });
const ana = tile('ana', 'camera', 1);
const bo = tile('bo', 'camera', 2);
const boScreen = tile('bo', 'screen', 3);

test('nothing to show: no stage', () => {
  assert.equal(chooseStage({ tiles: [] }), undefined);
});

test('alone: your own camera; with others: whoever showed up first', () => {
  assert.equal(chooseStage({ tiles: [me] }), 'me:camera');
  assert.equal(chooseStage({ tiles: [me, bo, ana] }), 'ana:camera');
});

test('a screen share beats cameras, but not your own screen share', () => {
  assert.equal(chooseStage({ tiles: [me, ana, bo, boScreen] }), 'bo:screen');
  const myScreen = tile('me', 'screen', 4, { isLocal: true });
  assert.equal(chooseStage({ tiles: [me, ana, myScreen] }), 'ana:camera');
});

test('the host spotlight beats the automatic choice, and shows their screen share first', () => {
  assert.equal(chooseStage({ tiles: [me, ana, bo], spotlight: 'bo' }), 'bo:camera');
  assert.equal(chooseStage({ tiles: [me, ana, bo, boScreen], spotlight: 'bo' }), 'bo:screen');
  assert.equal(chooseStage({ tiles: [me, ana, bo], spotlight: 'me' }), 'me:camera');
});

test('your own pin beats the spotlight', () => {
  assert.equal(chooseStage({ tiles: [me, ana, bo], spotlight: 'bo', pin: 'ana:camera' }), 'ana:camera');
});

test('a pin or spotlight on someone who left or turned the camera off falls back', () => {
  assert.equal(chooseStage({ tiles: [me, ana], pin: 'bo:camera', spotlight: 'bo' }), 'ana:camera');
  const boOff = { ...bo, live: false };
  assert.equal(chooseStage({ tiles: [me, ana, boOff], spotlight: 'bo' }), 'ana:camera');
  const anaOff = { ...ana, live: false };
  assert.equal(chooseStage({ tiles: [me, anaOff, bo], pin: 'ana:camera' }), 'bo:camera');
});

test('spotlight messages: only from hosts or your server, on the spotlight topic', () => {
  const host = { identity: 'host-1' };
  assert.equal(readSpotlight({ topic: TOPIC, from: host, payload: spotlightPayload('guest-2') }), 'guest-2');
  assert.equal(readSpotlight({ topic: TOPIC, from: host, payload: spotlightPayload(null) }), null);
  assert.equal(readSpotlight({ topic: TOPIC, payload: spotlightPayload('guest-2') }), 'guest-2', 'REST API: no sender');
  assert.equal(readSpotlight({ topic: TOPIC, from: { identity: 'guest-9' }, payload: spotlightPayload('guest-9') }), undefined);
  assert.equal(readSpotlight({ topic: 'chat', from: host, payload: spotlightPayload('guest-2') }), undefined);
  assert.equal(readSpotlight({ topic: TOPIC, from: host, payload: 'not json' }), undefined);
  assert.equal(readSpotlight({ topic: TOPIC, from: host, payload: '{"identity":42}' }), undefined);
});
