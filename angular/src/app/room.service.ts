// RoomService: the one place that talks to @purpleume/rtc. It turns room
// events into signals; components inject it and read the signals.
//
// Provided by CallComponent (providers: [RoomService]), so each call gets its
// own instance and Angular destroys it, and leaves the room, with the component.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { firstValueFrom } from 'rxjs';

/** What a tile needs to know about one participant. */
export interface Tile {
  readonly identity: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly camera: Track | undefined;
  readonly microphone: Track | undefined;
  readonly micMuted: boolean;
}

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A message for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `token: HTTP ${err.status}`;
  return err instanceof Error ? err.message : String(err);
}

function tileOf(p: Participant, label = p.name ?? p.identity): Tile {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
  };
}

@Injectable()
export class RoomService {
  readonly #http = inject(HttpClient);
  #room: Room | undefined;
  #seat: string | undefined; // lets the server give this participant a new token on reconnect
  #roomName = '';
  #displayName = '';

  /** Every participant, you first. A new array on every change, so @for and computed() see it. */
  readonly tiles = signal<readonly Tile[]>([]);
  readonly state = signal<ConnectionState>('idle');
  readonly error = signal('');
  readonly leftReason = signal('');
  readonly micMuted = signal(false);
  readonly cameraOff = signal(false);
  readonly connected = computed(() => this.state() === 'connected');

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.leave());
  }

  async join(roomName: string, displayName: string): Promise<void> {
    if (this.state() !== 'idle') return;
    this.#roomName = roomName;
    this.#displayName = displayName;
    this.state.set('connecting');
    // purpleume:excerpt start
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const room = await Room.connect(await this.#getToken(), { getToken: () => this.#getToken() });
      if (this.state() !== 'connecting') {
        await room.disconnect(); // left while connecting
        return;
      }
      this.#room = room;
      const refresh = () => this.#refresh();
      for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
        room.on(event, refresh);
      }
      room.on('reconnecting', () => this.state.set('reconnecting'));
      room.on('reconnected', () => {
        this.state.set('connected');
        this.#refresh();
      });
      room.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.state.set('disconnected');
        this.leftReason.set(reason);
        if (error) this.error.set(describe(error));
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
    // purpleume:excerpt end
  }

  // Mute keeps the track published and sends nothing; the indicator stays on.
  async toggleMicrophone(): Promise<void> {
    if (!this.#room) return;
    try {
      await this.#room.localParticipant.setMuted('microphone', !this.micMuted());
    } catch (err) {
      this.error.set(describe(err)); // forbidden: the server muted this microphone
    }
    this.#refresh();
  }

  async toggleCamera(): Promise<void> {
    if (!this.#room) return;
    try {
      await this.#room.localParticipant.setMuted('camera', !this.cameraOff());
    } catch (err) {
      this.error.set(describe(err));
    }
    this.#refresh();
  }

  async leave(): Promise<void> {
    if (this.state() === 'connecting') this.state.set('disconnected');
    await this.#room?.disconnect();
  }

  // Asks the token endpoint. It decides the identity; the API key secret stays there.
  async #getToken(): Promise<string> {
    const body = await firstValueFrom(
      this.#http.post<{ token: string; seat: string }>('/api/token', { room: this.#roomName, name: this.#displayName, seat: this.#seat }),
    );
    this.#seat = body.seat;
    return body.token;
  }

  // SDK event handlers update signals; templates refresh with or without zone.js.
  #refresh(): void {
    const room = this.#room;
    if (!room) {
      this.tiles.set([]);
      return;
    }
    const me = room.localParticipant;
    this.tiles.set([tileOf(me, `${this.#displayName} (you)`), ...[...room.remoteParticipants.values()].map((p) => tileOf(p))]);
    this.micMuted.set(me.getPublication('microphone')?.muted ?? false);
    this.cameraOff.set(me.getPublication('camera')?.muted ?? false);
  }
}
