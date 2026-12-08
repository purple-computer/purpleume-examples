import { expect, test } from 'vitest';

import { PurpleumeError, type Participant } from '@purpleume/rtc';

import { describe as describeError, tileOf } from '../src/composables/useRoom.ts';

// Stand-ins for the SDK's participants: only what tileOf reads.
function participant(isLocal: boolean, pubs: Record<string, { muted: boolean; track?: object }>): Participant {
  return {
    identity: isLocal ? 'guest-me' : 'guest-other',
    name: isLocal ? 'Me' : 'Other',
    isLocal,
    getPublication: (source: string) => pubs[source],
  } as unknown as Participant;
}

test('a tile carries the camera, and the microphone only for remote participants', () => {
  const cam = { id: 'cam' };
  const mic = { id: 'mic' };
  const remote = tileOf(participant(false, { camera: { muted: false, track: cam }, microphone: { muted: true, track: mic } }));
  expect(remote).toMatchObject({ identity: 'guest-other', name: 'Other', isLocal: false, micMuted: true });
  expect(remote.camera).toBe(cam);
  expect(remote.microphone).toBe(mic);

  const local = tileOf(participant(true, { camera: { muted: false, track: cam }, microphone: { muted: false, track: mic } }), 'Me (you)');
  expect(local.name).toBe('Me (you)');
  expect(local.microphone).toBeUndefined(); // your own sound is not played back
});

test('a participant who has not published yet has an empty tile', () => {
  const t = tileOf(participant(false, {}));
  expect(t.camera).toBeUndefined();
  expect(t.micMuted).toBe(false);
});

test('errors are described by code', () => {
  const err = Object.assign(Object.create(PurpleumeError.prototype), { code: 'limit_exceeded', limit: 'room_participants', message: '' }) as PurpleumeError;
  expect(describeError(err)).toBe('This room is full.');
  expect(describeError(new Error('room: 3 to 40 lowercase letters, digits or dashes'))).toMatch(/^room:/);
});
