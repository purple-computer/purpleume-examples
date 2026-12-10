import assert from 'node:assert/strict';
import { test } from 'node:test';

import { roomLine, sortMembers, stateLabel, stateOf, type Member } from '../src/members.ts';

test('the state of a microphone: on, muted, or none published', () => {
  assert.equal(stateOf({ muted: false }), 'speaking');
  assert.equal(stateOf({ muted: true }), 'muted');
  assert.equal(stateOf(undefined), 'listening');
  assert.equal(stateLabel.listening, 'Listening');
});

test('you first, then by name, whatever the case', () => {
  const m = (name: string, isYou = false): Member => ({ identity: name, name, state: 'speaking', isYou });
  assert.deepEqual(
    sortMembers([m('bob'), m('Zoe', true), m('Ada'), m('carl')]).map((x) => x.name),
    ['Zoe', 'Ada', 'bob', 'carl'],
  );
});

test('the line under the title', () => {
  assert.equal(roomLine(1, false), 'Only you so far');
  assert.equal(roomLine(3, false), '3 people in the room');
  assert.equal(roomLine(3, true), 'Reconnecting...');
});
