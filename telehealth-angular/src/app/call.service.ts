// CallService: the one place that talks to @purpleume/rtc. It turns room
// events into signals; the visit components inject it and read the signals.
//
// Provided by the patient's and the clinician's visit components
// (providers: [CallService]), so each visit view gets its own instance and
// Angular destroys it, and leaves the room, with the component.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type ConnectionQuality, type DisconnectReason, type Participant, type Track } from '@purpleume/rtc';
import { firstValueFrom } from 'rxjs';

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

export type CallState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A sentence for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded') return 'The visit room is full for the plan of the account that runs it.';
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
    name: p.isLocal ? 'You' : (p.name ?? p.identity),
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
    quality: p.connectionQuality,
  };
}

@Injectable()
export class CallService {
  readonly #http = inject(HttpClient);
  #room: Room | undefined;
  #tokenUrl = '';

  /** You, then the other person once they are in. */
  readonly tiles = signal<readonly Tile[]>([]);
  readonly state = signal<CallState>('idle');
  /** Why the call ended: the SDK's reason. */
  readonly reason = signal<DisconnectReason | undefined>(undefined);
  readonly error = signal('');
  readonly micMuted = signal(false);
  readonly cameraOff = signal(false);
  readonly connected = computed(() => this.state() === 'connected');
  /** The visit was ended by the clinician: the server closed the room. */
  readonly ended = computed(() => this.reason() === 'room_closed');

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.leave());
  }

  /** Joins with a token from `tokenUrl` (POST), and fetches a new one there when the SDK reconnects. */
  async join(tokenUrl: string): Promise<void> {
    if (this.state() !== 'idle') return;
    this.#tokenUrl = tokenUrl;
    this.state.set('connecting');
    try {
      const room = await Room.connect(await this.#getToken(), { getToken: () => this.#getToken() });
      if (this.state() !== 'connecting') {
        await room.disconnect(); // left while connecting
        return;
      }
      this.#room = room;
      const refresh = () => this.#refresh();
      for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished', 'connectionQuality'] as const) {
        room.on(event, refresh);
      }
      room.on('reconnecting', () => this.state.set('reconnecting'));
      room.on('reconnected', () => {
        this.state.set('connected');
        this.#refresh();
      });
      room.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.reason.set(reason);
        this.state.set('disconnected');
        if (error && reason !== 'room_closed') this.error.set(describe(error));
        this.#refresh();
      });
      this.state.set('connected');
      this.#refresh();
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      this.error.set(describe(err));
      await this.#room?.disconnect();
      this.#room = undefined;
      this.state.set('disconnected');
      this.#refresh();
    }
  }

  // Mute keeps the track published and sends nothing.
  async toggleMicrophone(): Promise<void> {
    await this.#try((room) => room.localParticipant.setMuted('microphone', !this.micMuted()));
  }

  async toggleCamera(): Promise<void> {
    await this.#try((room) => room.localParticipant.setMuted('camera', !this.cameraOff()));
  }

  async leave(): Promise<void> {
    if (this.state() === 'connecting') this.state.set('disconnected');
    await this.#room?.disconnect();
  }

  async #try(run: (room: Room) => Promise<void>): Promise<void> {
    if (!this.#room) return;
    try {
      await run(this.#room);
    } catch (err) {
      this.error.set(describe(err));
    }
    this.#refresh();
  }

  // The server decides whether this browser may have a token now; the API
  // key secret stays there.
  async #getToken(): Promise<string> {
    const body = await firstValueFrom(this.#http.post<{ token: string }>(this.#tokenUrl, null));
    return body.token;
  }

  // SDK event handlers update signals; templates refresh without zone.js.
  #refresh(): void {
    const room = this.#room;
    if (!room) {
      this.tiles.set([]);
      return;
    }
    const me = room.localParticipant;
    this.tiles.set([me, ...room.remoteParticipants.values()].map(tileOf));
    this.micMuted.set(me.getPublication('microphone')?.muted ?? false);
    this.cameraOff.set(me.getPublication('camera')?.muted ?? false);
  }
}
