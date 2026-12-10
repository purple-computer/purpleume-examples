import assert from 'node:assert/strict';
import { test } from 'node:test';

import { afterDisconnect, chatAuthor, cleanCode, handPayload, speakDecision, speakNote } from '../src/lesson.ts';

test('class codes: six letters and digits, typed in any case', () => {
  assert.equal(cleanCode('k7mq2d'), 'K7MQ2D');
  assert.equal(cleanCode(' K7M Q2D '), 'K7MQ2D');
  assert.equal(cleanCode('K7MQ2'), '');
  // The codes leave out letters and digits that look alike: I, O, 0 and 1.
  assert.equal(cleanCode('K7MQ2O'), '');
  assert.equal(cleanCode('K7MQ21'), '');
});

test('a raised hand is a small JSON payload', () => {
  assert.equal(handPayload(true), '{"raised":true}');
  assert.equal(handPayload(false), '{"raised":false}');
});

test('only the server can let a student speak', () => {
  assert.equal(speakDecision('{"allowed":true}', undefined), true);
  assert.equal(speakDecision('{"allowed":false}', undefined), false);
  // Sent by another participant: ignored.
  assert.equal(speakDecision('{"allowed":true}', { identity: 'student-x' }), null);
  assert.equal(speakDecision('not json', undefined), null);
  assert.equal(speakDecision('{"allowed":"yes"}', undefined), null);
  assert.equal(speakNote(true), 'The teacher let you speak.');
  assert.equal(speakNote(false), 'The teacher stopped you speaking.');
});

test('chat authors', () => {
  assert.equal(chatAuthor('teacher', 'Teacher'), 'Teacher');
  assert.equal(chatAuthor('student-1', 'Mia'), 'Mia');
  assert.equal(chatAuthor('student-1', undefined), 'A student');
});

test('the end of the class, and other disconnects', () => {
  assert.deepEqual(afterDisconnect('room_closed'), { over: true, note: 'The class has ended.' });
  assert.deepEqual(afterDisconnect('kicked'), { over: false, note: 'You were removed from the class.' });
  assert.equal(afterDisconnect('reconnect_failed').over, false);
});
