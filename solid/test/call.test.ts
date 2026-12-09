import { expect, test } from 'vitest';

import { PurpleumeError, type Participant, type Room } from '@purpleume/rtc';
import { createEffect, createRoot } from 'solid-js';
import { createStore } from 'solid-js/store';

import { bindRoom, describe as describeError, personOf, type Person } from '../src/call.ts';

type Pubs = Record<string, { muted: boolean; track?: object }>;

// The SDK's tracks are class instances, which a Solid store keeps as they are
// (it wraps only plain objects and arrays). The stand-ins are too.
class FakeTrack {
  id: string;
  constructor(id: string) {
    this.id = id;
  }
}

// Stand-ins for the SDK's participants: only what personOf reads.
function participant(identity: string, isLocal: boolean, pubs: Pubs = {}): Participant & { pubs: Pubs } {
  const p = {
    identity,
    name: identity.toUpperCase(),
    isLocal,
    connectionQuality: 'good',
    pubs,
    getPublication: (source: string) => p.pubs[source],
  };
  return p as unknown as Participant & { pubs: Pubs };
}

// A stand-in for the Room: on() keeps the listeners, emit() calls them.
function fakeRoom(local: Participant, remotes: Participant[]) {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const remoteParticipants = new Map(remotes.map((p) => [p.identity, p]));
  const room = {
    localParticipant: local,
    remoteParticipants,
    on(event: string, fn: (e: unknown) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), fn]);
      return room;
    },
  };
  const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((fn) => fn(payload));
  return { room: room as unknown as Room, emit, remoteParticipants };
}

test('a person carries the camera, the screen, and the microphone only for remote participants', () => {
  const cam = { id: 'cam' };
  const mic = { id: 'mic' };
  const scr = { id: 'scr' };
  const remote = personOf(participant('ben', false, { camera: { muted: false, track: cam }, microphone: { muted: true, track: mic }, screen: { muted: false, track: scr } }));
  expect(remote).toMatchObject({ identity: 'ben', name: 'BEN', isLocal: false, micMuted: true, cameraMuted: false, quality: 'good' });
  expect(remote.camera).toBe(cam);
  expect(remote.screen).toBe(scr);
  expect(remote.microphone).toBe(mic);

  const local = personOf(participant('me', true, { microphone: { muted: false, track: mic } }), 'Me (you)');
  expect(local.name).toBe('Me (you)');
  expect(local.microphone).toBeUndefined(); // your own sound is not played back
});

test('room events update the store by path: a quality change does not touch the tracks', () => {
  createRoot((dispose) => {
    const me = participant('me', true);
    const ben = participant('ben', false, { camera: { muted: false, track: new FakeTrack('cam1') } });
    const { room, emit, remoteParticipants } = fakeRoom(me, [ben]);
    const [people, setPeople] = createStore<Record<string, Person>>({});
    bindRoom(room, setPeople, 'Me (you)');
    expect(Object.keys(people)).toEqual(['me', 'ben']);
    expect(people.me!.name).toBe('Me (you)');

    // Count how often an effect that reads only Ben's camera runs.
    let cameraRuns = 0;
    createEffect(() => {
      void people.ben?.camera;
      cameraRuns++;
    });
    const runsAtStart = cameraRuns;

    emit('connectionQuality', { participant: ben, quality: 'poor' });
    expect(people.ben!.quality).toBe('poor');
    expect(cameraRuns).toBe(runsAtStart);

    // A new camera track reaches the store.
    const cam2 = new FakeTrack('cam2');
    ben.pubs.camera = { muted: false, track: cam2 };
    emit('trackSubscribed', { participant: ben });
    expect(people.ben!.camera).toBe(cam2);

    // Someone joins and leaves.
    const cy = participant('cy', false);
    remoteParticipants.set('cy', cy);
    emit('participantJoined', { participant: cy });
    expect(Object.keys(people)).toEqual(['me', 'ben', 'cy']);
    remoteParticipants.delete('ben');
    emit('participantLeft', { participant: ben });
    expect(Object.keys(people)).toEqual(['me', 'cy']);

    // A late event for Ben does not bring his tile back.
    emit('trackUnsubscribed', { participant: ben });
    emit('connectionQuality', { participant: ben, quality: 'lost' });
    expect(Object.keys(people)).toEqual(['me', 'cy']);
    dispose();
  });
});

test('errors are described by code', () => {
  const err = Object.assign(Object.create(PurpleumeError.prototype), { code: 'limit_exceeded', limit: 'room_participants', message: '' }) as PurpleumeError;
  expect(describeError(err)).toBe('This room is full.');
  expect(describeError(new Error('room: 3 to 40 lowercase letters, digits or dashes'))).toMatch(/^room:/);
});
