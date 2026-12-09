// The helpers of the page's RandomChat class. The class itself talks to the
// browser's camera and to purpleUMe; these parts need neither.
import { PurpleumeError, type Participant } from '@purpleume/rtc';
import { expect, test } from 'vitest';

import { leftNote, message, spendingLimit, viewOf } from '../src/lib/random-chat.svelte.ts';

const err = (fields: Record<string, unknown>) => Object.assign(Object.create(PurpleumeError.prototype), { message: 'm', ...fields }) as PurpleumeError;

test('a tile shows the camera unless it is muted, and the sound of the other person only', () => {
  const cam = { id: 'cam' };
  const mic = { id: 'mic' };
  const person = (isLocal: boolean, camera: Record<string, unknown>) =>
    ({ isLocal, getPublication: (s: string) => (s === 'camera' ? camera : { track: mic }) }) as unknown as Participant;
  expect(viewOf(person(false, { track: cam, muted: false }))).toMatchObject({ video: cam, audio: mic, flagged: false });
  expect(viewOf(person(true, { track: cam, muted: false }))).toMatchObject({ video: cam, audio: undefined });
  expect(viewOf(person(false, { track: cam, muted: true }))?.video).toBeUndefined();
  expect(viewOf(person(false, { track: cam, muted: false, moderation: 'flagged' }))?.flagged).toBe(true);
  expect(viewOf(undefined)).toBeUndefined();
});

test('a removed peer reads differently from one who left', () => {
  for (const reason of ['kicked', 'banned', 'moderation']) expect(leftNote(reason)).toBe('The other person was removed.');
  expect(leftNote('left')).toBe('The other person left.');
});

test('the spending limit stops the search instead of trying again', () => {
  expect(spendingLimit(err({ code: 'limit_exceeded', limit: 'spending_limit' }))).toBe(true);
  expect(spendingLimit(err({ code: 'room_closed', reason: 'spending_limit' }))).toBe(true);
  expect(spendingLimit(err({ code: 'connection_failed' }))).toBe(false);
  expect(spendingLimit(new Error('x'))).toBe(false);
  expect(message(err({ code: 'not_connected', message: 'not connected' }))).toBe('not_connected: not connected');
});
