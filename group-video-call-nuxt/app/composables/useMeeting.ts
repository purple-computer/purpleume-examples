// useMeeting: the meeting's room as refs and functions, around @purpleume/rtc.
// Used only by MeetingCall.client.vue, which Nuxt renders in the browser
// alone, so the SDK is never loaded during server rendering.
import { Room, type ConnectionQuality, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';

import { describeError } from '~/utils/errors';

/** The devices chosen in the lobby; undefined is the browser's default. */
export type Devices = { cameraId?: string; microphoneId?: string };

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  /** The microphone, for the sound (remote only) and the active speaker (everyone). */
  microphone: Track | undefined;
  micMuted: boolean;
  quality: ConnectionQuality;
}

/** The shared screen, when someone shares. */
export interface Screen {
  identity: string;
  name: string;
  isLocal: boolean;
  track: Track;
}

// The SDK's Room changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'trackEnded',
  'connectionQuality',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: mic && !mic.muted ? mic.track : undefined,
    micMuted: mic?.muted ?? false,
    quality: p.connectionQuality,
  };
}

export function useMeeting(meetingId: string, onEnd: (note: string) => void) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the computed values below when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const state = ref<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const note = ref('');
  const pending = ref(false);
  const cameraDevices = shallowRef<MediaDeviceInfo[]>([]);
  const microphoneDevices = shallowRef<MediaDeviceInfo[]>([]);
  let devices: Devices = {};
  const refresh = () => version.value++;

  // Called to join and again when a reconnect needs a fresh token.
  async function getToken(): Promise<string> {
    return (await $fetch<{ token: string }>(`/api/meetings/${meetingId}/token`, { method: 'POST' })).token;
  }

  async function listDevices(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    cameraDevices.value = all.filter((d) => d.kind === 'videoinput');
    microphoneDevices.value = all.filter((d) => d.kind === 'audioinput');
  }

  async function join(chosen: Devices): Promise<void> {
    devices = chosen;
    try {
      const r = await Room.connect(await getToken(), { getToken });
      room.value = r;
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('reconnecting', () => (state.value = 'reconnecting'));
      r.on('reconnected', () => (state.value = 'connected'));
      r.on('limitExceeded', (e) => (note.value = e.message));
      // A headset or webcam plugged in or removed: the menus follow.
      r.on('devicesChanged', () => void listDevices());
      r.on('disconnected', ({ reason, error }) => {
        room.value = null;
        onEnd(reason === 'client_initiated' ? 'You left the meeting.' : error ? describeError(error) : `The meeting ended: ${reason}.`);
      });
      state.value = 'connected';
      refresh();
      // Simulcast is on for cameras by default: each viewer gets the layer
      // that fits its bandwidth.
      await r.localParticipant.publishCamera({ deviceId: devices.cameraId }).catch((err) => (note.value = `Camera: ${describeError(err)}`));
      await r.localParticipant.publishMicrophone({ deviceId: devices.microphoneId }).catch((err) => (note.value = `Microphone: ${describeError(err)}`));
      await listDevices();
      refresh();
    } catch (err) {
      await room.value?.disconnect();
      room.value = null;
      onEnd(describeError(err));
    }
  }

  /** The room, read so that a computed value follows its changes. */
  const current = () => (version.value >= 0 ? room.value : null);

  const participants = computed<Tile[]>(() => {
    const r = current();
    if (!r) return [];
    return [tileOf(r.localParticipant), ...[...r.remoteParticipants.values()].map(tileOf)];
  });

  const screen = computed<Screen | undefined>(() => {
    const r = current();
    if (!r) return undefined;
    for (const p of [r.localParticipant, ...r.remoteParticipants.values()]) {
      const track = p.getPublication('screen')?.track;
      if (track) return { identity: p.identity, name: p.name ?? p.identity, isLocal: p.isLocal, track };
    }
    return undefined;
  });

  const micMuted = computed(() => current()?.localParticipant.getPublication('microphone')?.muted ?? false);
  const cameraOn = computed(() => current()?.localParticipant.getPublication('camera') !== undefined);
  const sharing = computed(() => current()?.localParticipant.getPublication('screen') !== undefined);
  const playbackBlocked = computed(() => (current()?.playbackBlockedElements.length ?? 0) > 0);

  /** Runs one change to what this participant publishes, one at a time. */
  async function change(run: (r: Room) => Promise<unknown>): Promise<void> {
    const r = room.value;
    if (!r || pending.value) return;
    pending.value = true;
    try {
      await run(r);
      note.value = '';
    } catch (err) {
      note.value = describeError(err);
    } finally {
      pending.value = false;
      refresh();
    }
  }

  const toggleMicrophone = () => change((r) => r.localParticipant.setMuted('microphone', !micMuted.value));
  // Stop camera unpublishes it, so the camera light goes off too.
  const toggleCamera = () =>
    change((r) => (cameraOn.value ? r.localParticipant.unpublish('camera') : r.localParticipant.publishCamera({ deviceId: devices.cameraId })));
  // The browser opens its screen picker only from a click: call this from one.
  const toggleScreen = () => change((r) => (sharing.value ? r.localParticipant.unpublish('screen') : r.localParticipant.publishScreen()));

  /** Another camera: the published track is replaced by one from that device. */
  const switchCamera = (deviceId: string) =>
    change(async (r) => {
      devices.cameraId = deviceId;
      await r.localParticipant.unpublish('camera');
      await r.localParticipant.publishCamera({ deviceId });
    });
  /** Another microphone, muted again if it was muted. */
  const switchMicrophone = (deviceId: string) =>
    change(async (r) => {
      const wasMuted = micMuted.value;
      devices.microphoneId = deviceId;
      await r.localParticipant.unpublish('microphone');
      await r.localParticipant.publishMicrophone({ deviceId });
      if (wasMuted) await r.localParticipant.setMuted('microphone', true);
    });

  /** Some browsers play sound only after a click: call this from the click itself. */
  function resumePlayback(): void {
    void room.value?.resumePlayback().then(refresh);
  }

  async function leave(): Promise<void> {
    await room.value?.disconnect();
  }

  // Navigating away (the back button, another page) leaves the room.
  onBeforeUnmount(() => void room.value?.disconnect());

  return {
    state,
    note,
    pending,
    participants,
    screen,
    micMuted,
    cameraOn,
    sharing,
    playbackBlocked,
    cameraDevices,
    microphoneDevices,
    join,
    toggleMicrophone,
    toggleCamera,
    toggleScreen,
    switchCamera,
    switchMicrophone,
    resumePlayback,
    leave,
  };
}
