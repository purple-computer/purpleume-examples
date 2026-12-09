import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanQuestion, COUNTER, INSTRUCTOR, parseRecipe, parseStep, raisedHands, sendWithRetry, stepMessage, studentLayout } from '../lib/kitchen';

test('the recipe is one step per line, and a step message round-trips', () => {
  const steps = parseRecipe('  Chop the onion \n\nSweat it in butter\n');
  assert.deepEqual(steps, ['Chop the onion', 'Sweat it in butter']);
  assert.deepEqual(parseStep(stepMessage(steps, 1)), { index: 1, total: 2, text: 'Sweat it in butter' });
  assert.deepEqual(parseStep(stepMessage(steps, 9)), { index: 1, total: 2, text: 'Sweat it in butter' });
  assert.equal(parseStep('not json'), null);
  assert.equal(parseStep('{"index":"1"}'), null);
});

test('questions lose control characters and are cut at 300 characters', () => {
  assert.equal(cleanQuestion(' How hot?\u0007 '), 'How hot?');
  assert.equal(cleanQuestion('x'.repeat(400)).length, 300);
});

test('raised hands follow the latest message of each student who is still there', () => {
  const events = [
    { identity: 'student-a', payload: 'up' },
    { identity: 'student-b', payload: 'up' },
    { identity: 'student-a', payload: 'down' },
    { identity: 'student-c', payload: 'up' },
  ];
  assert.deepEqual(raisedHands(events, new Set(['student-a', 'student-b'])), ['student-b']);
});

test('students see the counter large and the face small, and can swap', () => {
  const people = [{ identity: 'student-a' }, { identity: INSTRUCTOR }, { identity: COUNTER }];
  const ids = (l: ReturnType<typeof studentLayout>) => [l.large?.identity, l.small?.identity];
  assert.deepEqual(ids(studentLayout(people)), [COUNTER, INSTRUCTOR]);
  assert.deepEqual(ids(studentLayout(people, true)), [INSTRUCTOR, COUNTER]);
  assert.deepEqual(ids(studentLayout(people.slice(0, 2))), [INSTRUCTOR, undefined]);
});

test('a message refused with not_connected is sent again; other errors are not', async () => {
  let n = 0;
  const flaky = async () => {
    if (++n < 3) throw Object.assign(new Error('not yet'), { code: 'not_connected' });
    return 'sent';
  };
  assert.equal(await sendWithRetry(flaky, 6, 1), 'sent');
  assert.equal(n, 3);
  await assert.rejects(sendWithRetry(async () => Promise.reject(Object.assign(new Error('no'), { code: 'forbidden' })), 6, 1), /no/);
});
