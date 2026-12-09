// MeetingService: the one place that talks to @purpleume/rtc. It turns room
// events into signals; the meeting components inject it and read the signals.
//
// Provided by MeetingComponent (providers: [MeetingService]), so each meeting
// view gets its own instance and Angular destroys it, and leaves the room,
// with the component.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type ConnectionQuality, type Participant, type Track } from '@purpleume/rtc';
import { firstValueFrom } from 'rxjs';

import { SpeakerMeter } from './speaker-meter';

/** What a tile needs to know about one participant. */
export interface Tile {
  readonly identity: string;
  readonly name: string;
  readonly isLocal: boolean;
  /** Undefined while the camera is off. */
  readonly camera: Track | undefined;
  readonly microphone: Track | undefined;
  readonly micMuted: boolean;
  readonly quality: ConnectionQuality;
}

/** A shared screen and who shares it. */
export interface Screen {
  readonly identity: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly track: Track;
}

/** The camera and microphone picked in the lobby; undefined is the browser's default. */
export interface Devices {
  readonly cameraId?: string;
  readonly microphoneId?: string;
}

export type MeetingState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A sentence for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'limit_exceeded') return 'This meeting is full for the plan of the account that runs it.';
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone (and screen sharing) for this site.';
    return `${err.code}: ${err.message}`;
  }
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
  return err instanceof Error ? err.message : String(err);
}

function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: p.isLocal ? `${p.name ?? 'You'} (you)` : (p.name ?? p.identity),
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: mic?.track,
    micMuted: mic?.muted ?? false,
    quality: p.connectionQuality,
  };
}

@Injectable()
export class MeetingService {
  readonly #http = inject(HttpClient);
  #room: Room | undefined;
  #meetingId = '';
  #meter: SpeakerMeter | undefined;

  /** Everyone, you first. A new array on every change, so @for and computed() see it. */
  readonly tiles = signal<readonly Tile[]>([]);
  /** The shared screen, while someone shares one. */
  readonly screen = signal<Screen | undefined>(undefined);
  /** The identity of the person speaking. */
  readonly speaker = signal<string | undefined>(undefined);
  readonly state = signal<MeetingState>('idle');
  readonly note = signal('');
  readonly leftReason = signal('');
  readonly micMuted = signal(false);
  readonly cameraOn = signal(false);
  readonly sharing = signal(false);
  readonly cameras = signal<readonly MediaDeviceInfo[]>([]);
  readonly microphones = signal<readonly MediaDeviceInfo[]>([]);
  readonly inCall = computed(() => this.state() === 'connected' || this.state() === 'reconnecting');
  /** Someone else is sharing: the Share screen button waits. */
  readonly othersShare = computed(() => this.screen() !== undefined && !this.screen()!.isLocal);

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.leave());
  }

  async join(meetingId: string, devices: Devices): Promise<void> {
    if (this.state() !== 'idle' && this.state() !== 'disconnected') return;
    this.#meetingId = meetingId;
    this.state.set('connecting');
    this.note.set('');
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const room = await Room.connect(await this.#getToken(), { getToken: () => this.#getToken() });
      if (this.state() !== 'connecting') {
        await room.disconnect(); // left while connecting
        return;
      }
      this.#room = room;
      this.#meter = new SpeakerMeter((identity) => this.speaker.set(identity));
      const refresh = () => this.#refresh();
      for (const event of ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'connectionQuality'] as const) {
        room.on(event, refresh);
      }
      // A headset or webcam was plugged in or removed: update the menus.
      room.on('devicesChanged', () => void this.#listDevices());
      room.on('limitExceeded', (e) => this.note.set(e.message));
      room.on('reconnecting', () => this.state.set('reconnecting'));
      room.on('reconnected', () => {
        this.state.set('connected');
        this.#refresh();
      });
      room.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.state.set('disconnected');
        this.leftReason.set(reason === 'client_initiated' ? 'You left the meeting.' : error ? describe(error) : `The meeting ended: ${reason}.`);
        this.#refresh();
      });
      this.state.set('connected');
      this.#refresh();
      // Simulcast is on for cameras: each viewer receives the layer that fits its bandwidth.
      await room.localParticipant.publishCamera({ deviceId: devices.cameraId }).catch((err: unknown) => this.note.set(`Camera: ${describe(err)}`));
      await room.localParticipant.publishMicrophone({ deviceId: devices.microphoneId }).catch((err: unknown) => this.note.set(`Microphone: ${describe(err)}`));
      this.#refresh();
      await this.#listDevices();
    } catch (err) {
      await this.#room?.disconnect();
      this.#room = undefined;
      this.state.set('disconnected');
      this.leftReason.set(describe(err));
      this.#refresh();
    }
  }

  // Mute keeps the track published and sends nothing.
  async toggleMicrophone(): Promise<void> {
    await this.#try(async (lp) => {
      if (!lp.getPublication('microphone')) await lp.publishMicrophone();
      else await lp.setMuted('microphone', !this.micMuted());
    });
  }

  async toggleCamera(): Promise<void> {
    await this.#try(async (lp) => {
      if (!lp.getPublication('camera')) await lp.publishCamera();
      else await lp.setMuted('camera', this.cameraOn());
    });
  }

  /** Called from the button's click: the browser opens its screen picker only from a user gesture. */
  async toggleScreen(): Promise<void> {
    await this.#try(async (lp) => {
      if (lp.getPublication('screen')) await lp.unpublish('screen');
      else await lp.publishScreen();
    });
  }

  /** One publication per source: a switch is unpublish, then publish from the new device. */
  async switchDevice(source: 'camera' | 'microphone', deviceId: string): Promise<void> {
    await this.#try(async (lp) => {
      if (lp.getPublication(source)) await lp.unpublish(source);
      if (source === 'camera') await lp.publishCamera({ deviceId });
      else await lp.publishMicrophone({ deviceId });
    });
  }

  async leave(): Promise<void> {
    if (this.state() === 'connecting') this.state.set('disconnected');
    this.#meter?.stop();
    this.#meter = undefined;
    await this.#room?.disconnect();
  }

  async #try(run: (lp: Room['localParticipant']) => Promise<void>): Promise<void> {
    if (!this.#room) return;
    try {
      await run(this.#room.localParticipant);
    } catch (err) {
      this.note.set(describe(err));
    }
    this.#refresh();
  }

  // The token route checks the meeting id and the attendee cookie set by the
  // lobby's join request. The API key secret stays on the server.
  async #getToken(): Promise<string> {
    const body = await firstValueFrom(this.#http.post<{ token: string }>(`/api/meetings/${this.#meetingId}/token`, null));
    return body.token;
  }

  async #listDevices(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    this.cameras.set(all.filter((d) => d.kind === 'videoinput'));
    this.microphones.set(all.filter((d) => d.kind === 'audioinput'));
  }

  // SDK event handlers update signals; templates refresh without zone.js.
  #refresh(): void {
    const room = this.#room;
    if (!room) {
      this.tiles.set([]);
      this.screen.set(undefined);
      this.#meter?.stop();
      this.#meter = undefined;
      return;
    }
    const everyone = [room.localParticipant, ...room.remoteParticipants.values()];
    this.tiles.set(everyone.map(tileOf));
    const sharer = everyone.find((p) => p.getPublication('screen')?.track);
    const track = sharer?.getPublication('screen')?.track;
    this.screen.set(sharer && track ? { identity: sharer.identity, name: sharer.name ?? sharer.identity, isLocal: sharer.isLocal, track } : undefined);

    const lp = room.localParticipant;
    this.micMuted.set(lp.getPublication('microphone')?.muted ?? true);
    const camera = lp.getPublication('camera');
    this.cameraOn.set(camera !== undefined && !camera.muted);
    this.sharing.set(lp.getPublication('screen') !== undefined);

    // Every unmuted microphone, yours too, goes to the speaker meter.
    const microphones = new Map<string, Track>();
    for (const p of everyone) {
      const mic = p.getPublication('microphone');
      if (mic?.track && !mic.muted) microphones.set(p.identity, mic.track);
    }
    this.#meter?.update(microphones);
  }
}
