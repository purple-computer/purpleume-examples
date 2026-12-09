import { expect, test } from 'vitest';

import { describeError, describeRtt, layoutFor, roomFromLink } from '../src/helpers.ts';

test('one-to-one up to two people, a grid above', () => {
  expect(layoutFor(1)).toBe('solo');
  expect(layoutFor(2)).toBe('pair');
  expect(layoutFor(3)).toBe('grid');
  expect(layoutFor(10)).toBe('grid');
});

test('the room comes from the link, and a bad one is dropped', () => {
  expect(roomFromLink('?room=Support-42')).toBe('support-42');
  expect(roomFromLink('?room=../admin')).toBe('');
  expect(roomFromLink('')).toBe('');
});

test('the network line says how the round trip will feel', () => {
  expect(describeRtt({ name: 'Tokyo, JP', rttMs: 12.4 })).toBe('Round trip to Tokyo, JP: 12 ms (good for a call).');
  expect(describeRtt({ name: 'Fremont', rttMs: 180 })).toMatch(/fine for a call/);
  expect(describeRtt({ name: 'Fremont', rttMs: 400 })).toMatch(/slow/);
  expect(describeRtt(null)).toMatch(/Could not reach/);
});

test('errors are described by code', () => {
  expect(describeError({ code: 'limit_exceeded', limit: 'room_participants' })).toBe('This room is full.');
  expect(describeError({ code: 'device_permission_denied' })).toMatch(/Allow the camera/);
  expect(describeError(new Error('room: 3 to 40 lowercase letters, digits or dashes'))).toMatch(/^room:/);
});
