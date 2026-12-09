// The meeting's room as runes, around @purpleume/rtc. Only Call.svelte creates
// one, in onMount, which runs in the browser alone, so the SDK never runs
// during server rendering.
import { Room, type ConnectionQuality, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';

import { describeError } from './errors.ts';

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

/** Asks the token endpoint; the attendee cookie says who is asking. */
export async function fetchToken(meetingId: string): Promise<string> {
  const res = await fetch(`/m/${meetingId}/token`, { method: 'POST' });
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  return body.token;
}

export class Meeting {
  state = $state<'connecting' | 'connected' | 'reconnecting'>('connecting');
  note = $state('');
  pending = $state(false);
  cameraDevices = $state.raw<MediaDeviceInfo[]>([]);
  microphoneDevices = $state.raw<MediaDeviceInfo[]>([]);

  // The Room stays a plain field: never wrapped in a $state proxy. `#version`
  // tells the $derived values below when the room changed inside.
  #room: Room | null = null;
  #version = $state(0);
  #devices: Devices = {};
  readonly #id: string;
  readonly #onEnd: (note: string) => void;

  constructor(meetingId: string, onEnd: (note: string) => void) {
    this.#id = meetingId;
    this.#onEnd = onEnd;
  }

  #refresh = () => void this.#version++;
  /** The room, read so that a $derived value follows its changes. */
  #current(): Room | null {
    return this.#version >= 0 ? this.#room : null;
  }

  async join(chosen: Devices): Promise<void> {
    this.#devices = { ...chosen };
    // purpleume:excerpt start
    try {
      // Called to join, and again by the SDK when a reconnect needs a fresh token.
      const getToken = () => fetchToken(this.#id);
      const room = await Room.connect(await getToken(), { getToken });
      this.#room = room;
      for (const e of REFRESH_ON) room.on(e, this.#refresh);
      room.on('reconnecting', () => (this.state = 'reconnecting'));
      room.on('reconnected', () => (this.state = 'connected'));
      room.on('limitExceeded', (e) => (this.note = e.message));
      // A headset or webcam plugged in or removed: the menus follow.
      room.on('devicesChanged', () => void this.#listDevices());
      room.on('disconnected', ({ reason, error }) => {
        this.#room = null;
        this.#refresh();
        this.#onEnd(reason === 'client_initiated' ? 'You left the meeting.' : error ? describeError(error) : `The meeting ended: ${reason}.`);
      });
      this.state = 'connected';
      this.#refresh();
      // Simulcast is on for cameras by default: each viewer gets the layer
      // that fits its bandwidth.
      await room.localParticipant.publishCamera({ deviceId: this.#devices.cameraId }).catch((err) => (this.note = `Camera: ${describeError(err)}`));
      await room.localParticipant.publishMicrophone({ deviceId: this.#devices.microphoneId }).catch((err) => (this.note = `Microphone: ${describeError(err)}`));
      await this.#listDevices();
      this.#refresh();
    } catch (err) {
      await this.#room?.disconnect();
      this.#room = null;
      this.#onEnd(describeError(err));
    }
    // purpleume:excerpt end
  }

  async #listDevices(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    this.cameraDevices = all.filter((d) => d.kind === 'videoinput');
    this.microphoneDevices = all.filter((d) => d.kind === 'audioinput');
  }

  /** You first, then everyone else. */
  participants = $derived.by<Tile[]>(() => {
    const r = this.#current();
    if (!r) return [];
    return [tileOf(r.localParticipant), ...[...r.remoteParticipants.values()].map(tileOf)];
  });

  screen = $derived.by<Screen | undefined>(() => {
    const r = this.#current();
    if (!r) return undefined;
    for (const p of [r.localParticipant, ...r.remoteParticipants.values()]) {
      const track = p.getPublication('screen')?.track;
      if (track) return { identity: p.identity, name: p.name ?? p.identity, isLocal: p.isLocal, track };
    }
    return undefined;
  });

  micMuted = $derived(this.#current()?.localParticipant.getPublication('microphone')?.muted ?? false);
  cameraOn = $derived(this.#current()?.localParticipant.getPublication('camera') !== undefined);
  sharing = $derived(this.#current()?.localParticipant.getPublication('screen') !== undefined);
  playbackBlocked = $derived((this.#current()?.playbackBlockedElements.length ?? 0) > 0);

  /** Runs one change to what this participant publishes, one at a time. */
  async #change(run: (r: Room) => Promise<unknown>): Promise<void> {
    const r = this.#room;
    if (!r || this.pending) return;
    this.pending = true;
    try {
      await run(r);
      this.note = '';
    } catch (err) {
      this.note = describeError(err);
    } finally {
      this.pending = false;
      this.#refresh();
    }
  }

  toggleMicrophone = () => this.#change((r) => r.localParticipant.setMuted('microphone', !this.micMuted));
  // Stop camera unpublishes it, so the camera light goes off too.
  toggleCamera = () =>
    this.#change((r) => (this.cameraOn ? r.localParticipant.unpublish('camera') : r.localParticipant.publishCamera({ deviceId: this.#devices.cameraId })));
  // The browser opens its screen picker only from a click: call this from one.
  toggleScreen = () => this.#change((r) => (this.sharing ? r.localParticipant.unpublish('screen') : r.localParticipant.publishScreen()));

  /** Another camera: the published track is replaced by one from that device. */
  switchCamera = (deviceId: string) =>
    this.#change(async (r) => {
      this.#devices.cameraId = deviceId;
      await r.localParticipant.unpublish('camera');
      await r.localParticipant.publishCamera({ deviceId });
    });

  /** Another microphone, muted again if it was muted. */
  switchMicrophone = (deviceId: string) =>
    this.#change(async (r) => {
      const wasMuted = this.micMuted;
      this.#devices.microphoneId = deviceId;
      await r.localParticipant.unpublish('microphone');
      await r.localParticipant.publishMicrophone({ deviceId });
      if (wasMuted) await r.localParticipant.setMuted('microphone', true);
    });

  /** Some browsers play sound only after a click: call this from the click itself. */
  resumePlayback = () => void this.#room?.resumePlayback().then(this.#refresh);

  leave = async (): Promise<void> => {
    await this.#room?.disconnect();
  };
}
