import { expect, test } from 'vitest';

import { PurpleumeError, type Participant } from '@purpleume/rtc';

import { describeError, tileOf } from '../app/composables/useCall';

function participant(isLocal: boolean, pubs: Record<string, { muted: boolean; track?: object }>): Participant {
  return { identity: isLocal ? 'guest-me' : 'guest-other', name: isLocal ? 'Me' : 'Other', isLocal, getPublication: (s: string) => pubs[s] } as unknown as Participant;
}

test('a tile carries the camera, and the microphone only for remote participants', () => {
  const cam = { id: 'cam' };
  const mic = { id: 'mic' };
  const remote = tileOf(participant(false, { camera: { muted: false, track: cam }, microphone: { muted: true, track: mic } }));
  expect(remote).toMatchObject({ identity: 'guest-other', name: 'Other', isLocal: false, micMuted: true });
  expect(remote.camera).toBe(cam);
  expect(remote.microphone).toBe(mic);
  expect(tileOf(participant(true, { microphone: { muted: false, track: mic } }), 'Me (you)').microphone).toBeUndefined();
});

test('errors are described by code, and the route\'s JSON error is shown as it is', () => {
  const err = Object.assign(Object.create(PurpleumeError.prototype), { code: 'limit_exceeded', limit: 'room_participants', message: '' }) as PurpleumeError;
  expect(describeError(err)).toBe('This room is full.');
  expect(describeError(Object.assign(new Error('[POST] "/api/token": 400'), { data: { error: 'room: 3 to 40 lowercase letters, digits or dashes' } }))).toMatch(/^room:/);
});
