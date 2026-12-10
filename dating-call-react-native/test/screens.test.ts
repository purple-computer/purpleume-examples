import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CallView } from '../src/api.ts';
import { callError, endedMessage, justEnded, moderationNotice, peerLeftNote, screenFor } from '../src/screens.ts';

const base: CallView = { id: 'c', state: 'ringing', reason: null, direction: 'incoming', peer: { id: 'alex', name: 'Alex' }, endedByMe: false };
const ended = (reason: string, more: Partial<CallView> = {}): CallView => ({ ...base, state: 'ended', reason, ...more });

test('the screen follows the call', () => {
  assert.equal(screenFor(null), 'matches');
  assert.equal(screenFor(base), 'incoming');
  assert.equal(screenFor({ ...base, direction: 'outgoing' }), 'outgoing');
  assert.equal(screenFor({ ...base, state: 'active' }), 'inCall');
  assert.equal(screenFor(ended('hung_up')), 'matches');
});

test('an end is noticed once, for the call that was shown', () => {
  assert.equal(justEnded(base, ended('missed')), true);
  assert.equal(justEnded(ended('missed'), ended('missed')), false);
  assert.equal(justEnded(null, ended('missed')), false);
  assert.equal(justEnded(base, { ...ended('missed'), id: 'other' }), false);
});

test('why a call ended, from each side', () => {
  assert.equal(endedMessage(ended('canceled')), 'Missed call from Alex.');
  assert.equal(endedMessage(ended('canceled', { direction: 'outgoing' })), null);
  assert.equal(endedMessage(ended('declined', { direction: 'outgoing' })), 'Alex declined the call.');
  assert.equal(endedMessage(ended('missed', { direction: 'outgoing' })), 'Alex did not answer.');
  assert.equal(endedMessage(ended('hung_up')), 'Alex hung up.');
  assert.equal(endedMessage(ended('hung_up', { endedByMe: true })), null);
  assert.equal(endedMessage(ended('reported', { endedByMe: true })), 'You reported Alex. They cannot call you again.');
  assert.equal(endedMessage(ended('reported')), 'The call ended.');
  assert.equal(endedMessage(ended('moderation')), 'The call ended: moderation flagged a video.');
  assert.equal(endedMessage(ended('something-new')), 'The call ended.');
});

test('call errors and the other person leaving, in words', () => {
  assert.equal(callError('busy', 'Sam'), 'Sam is in another call, or you are.');
  assert.equal(callError('blocked', 'Sam'), 'You cannot call Sam.');
  assert.equal(callError('you can only call your matches', 'Sam'), 'you can only call your matches');
  assert.equal(peerLeftNote('banned', 'Sam'), 'Sam was removed from the call.');
  assert.equal(peerLeftNote('left', 'Sam'), 'Sam left the call.');
  assert.equal(peerLeftNote(undefined, 'Sam'), 'Sam left the call.');
});

test('moderation notices', () => {
  assert.equal(moderationNotice('flagged'), 'Video hidden by moderation');
  assert.equal(moderationNotice('paused'), 'Video is not being checked right now');
  assert.equal(moderationNotice('clear'), null);
  assert.equal(moderationNotice(undefined), null);
});
