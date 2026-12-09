import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isSharing, presenterOf, placeOf, shareButton } from '../public/layout.js';

// Stand-ins for SDK participants: an identity and publications keyed by sid.
const person = (identity, sources = ['camera', 'microphone'], isLocal = false) => ({
  identity,
  isLocal,
  publications: new Map(sources.map((source, i) => [`tr_${identity}_${i}`, { source }])),
});

test('a participant with a screen publication is sharing', () => {
  assert.equal(isSharing(person('a', ['camera', 'screen'])), true);
  assert.equal(isSharing(person('a')), false);
  assert.equal(isSharing(person('a', [])), false);
});

test('nobody sharing: no presenter, every camera in the grid', () => {
  const presenter = presenterOf([person('me', undefined, true), person('b')]);
  assert.equal(presenter, null);
  assert.equal(placeOf('me', presenter), 'grid');
  assert.equal(placeOf('b', presenter), 'grid');
});

test('someone sharing: their camera beside the screen, the rest in the strip', () => {
  const presenter = presenterOf([person('me', undefined, true), person('b', ['camera', 'microphone', 'screen']), person('c')]);
  assert.equal(presenter, 'b');
  assert.equal(placeOf('b', presenter), 'side');
  assert.equal(placeOf('me', presenter), 'strip');
  assert.equal(placeOf('c', presenter), 'strip');
});

test('two screens at once: every page picks the same one', () => {
  const a = person('guest-a', ['screen']);
  const b = person('guest-b', ['screen']);
  assert.equal(presenterOf([a, b]), 'guest-a');
  assert.equal(presenterOf([b, a]), 'guest-a');
});

test('the Share button follows the token, the browser and the stage', () => {
  const presenterSources = ['camera', 'microphone', 'screen'];
  assert.deepEqual(shareButton({ sources: ['camera', 'microphone'], hasDisplayMedia: true, presenter: null, me: 'me' }).show, false);
  assert.deepEqual(shareButton({ sources: presenterSources, hasDisplayMedia: false, presenter: null, me: 'me' }).show, false);
  assert.deepEqual(shareButton({ sources: presenterSources, hasDisplayMedia: true, presenter: null, me: 'me' }), { show: true, enabled: true, label: 'Share screen' });
  assert.deepEqual(shareButton({ sources: presenterSources, hasDisplayMedia: true, presenter: 'me', me: 'me' }), { show: true, enabled: true, label: 'Stop sharing' });
  assert.deepEqual(shareButton({ sources: presenterSources, hasDisplayMedia: true, presenter: 'b', me: 'me' }), { show: true, enabled: false, label: 'Someone is presenting' });
});
