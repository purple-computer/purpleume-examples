import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isInterviewer, panelRecipients, RECORDER_IDENTITY } from '../../app/javascript/panel.js';

const me = 'interviewer-00000000-0000-0000-0000-000000000001';
const other = 'interviewer-00000000-0000-0000-0000-000000000002';

test('a panel line goes to the other interviewers only', () => {
  assert.deepEqual(panelRecipients([me, other, 'candidate-abc', RECORDER_IDENTITY], me), [other]);
});

test('with no other interviewer there is no list at all, never an empty one', () => {
  // A message without `to` would reach everyone, the candidate included.
  assert.equal(panelRecipients([me, 'candidate-abc', RECORDER_IDENTITY], me), null);
  assert.equal(panelRecipients([], me), null);
});

test('at most 16 recipients, the limit of `to`', () => {
  const many = Array.from({ length: 20 }, (_, i) => `interviewer-${i}`);
  assert.equal(panelRecipients(many, me).length, 16);
});

test('interviewers are told apart by their identity', () => {
  assert.equal(isInterviewer(other), true);
  assert.equal(isInterviewer('candidate-abc'), false);
  assert.equal(isInterviewer(RECORDER_IDENTITY), false);
});
