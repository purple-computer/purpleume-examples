import { test } from 'node:test';
import assert from 'node:assert/strict';

import { peopleOf, stateText, roomLine } from '../public/voice.js';

// Stand-ins for SDK participants: getPublication('microphone') and a muted flag.
const person = (identity, name, mic, isLocal = false) => ({
  identity,
  name,
  isLocal,
  getPublication: (source) => (source === 'microphone' && mic ? { source, muted: mic === 'muted' } : undefined),
});

test('speakers first, then listeners, each by name', () => {
  const rows = peopleOf([
    person('a', 'Zoe'),
    person('b', 'Ben', 'live'),
    person('c', 'Ana', 'muted'),
    person('me', 'Kim', undefined, true),
  ]);
  assert.deepEqual(rows.map((r) => r.name), ['Ana', 'Ben', 'Kim (you)', 'Zoe']);
  assert.deepEqual(rows.map((r) => stateText(r)), ['muted', 'on the mic', 'listening', 'listening']);
});

test('a participant without a name shows the identity', () => {
  assert.equal(peopleOf([person('guest-1', undefined)])[0].name, 'guest-1');
});

test('the status line says the room is voice only, and the role', () => {
  assert.equal(roomLine('lobby', { maxResolution: 'audio', canPublish: true }), 'In lobby (voice only) as a speaker');
  assert.equal(roomLine('lobby', { maxResolution: 'audio', canPublish: false }), 'In lobby (voice only) as a listener');
  assert.equal(roomLine('lobby', { maxResolution: undefined, canPublish: false }), 'In lobby (video up to 720p) as a listener');
});
