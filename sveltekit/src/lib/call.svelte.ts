// The call as runes: Call holds the room and exposes $state that the page
// reads. Only the browser creates one (in onMount), so the SDK never runs
// during server rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
  quality: string;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A message for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

export function tileOf(p: Participant, label = p.name ?? p.identity): Tile {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
    quality: p.connectionQuality,
  };
}

/** Asks the token endpoint; the cookie says who is asking. */
export async function fetchToken(room: string): Promise<string> {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; message?: string };
  if (!res.ok || !body.token) throw new Error(body.message ?? `token: HTTP ${res.status}`);
  return body.token;
}

export class Call {
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  tiles = $state.raw<Tile[]>([]);
  status = $state<Status>('idle');
  error = $state('');
  leftReason = $state('');
  micMuted = $state(false);
  cameraOff = $state(false);

  #room: Room | undefined;
  readonly #roomName: string;
  readonly #displayName: string;

  constructor(roomName: string, displayName: string) {
    this.#roomName = roomName;
    this.#displayName = displayName;
  }

  async join(): Promise<void> {
    // purpleume:excerpt start
    if (this.status !== 'idle') return;
    this.status = 'connecting';
    try {
      const getToken = () => fetchToken(this.#roomName);
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const room = await Room.connect(await getToken(), { getToken });
      if (this.status !== 'connecting') {
        await room.disconnect(); // the page was left while connecting
        return;
      }
      this.#room = room;
      const refresh = () => this.#refresh();
      for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished', 'connectionQuality'] as const) {
        room.on(event, refresh);
      }
      room.on('reconnecting', () => (this.status = 'reconnecting'));
      room.on('reconnected', () => {
        this.status = 'connected';
        this.#refresh();
      });
      room.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.status = 'disconnected';
        this.leftReason = reason;
        if (error) this.error = describe(error);
        this.#refresh();
      });
      this.status = 'connected';
      this.#refresh();
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      this.error = describe(err);
      await this.#room?.disconnect();
      this.#room = undefined;
      this.status = 'disconnected';
      this.#refresh();
    }
    // purpleume:excerpt end
  }

  // Mute keeps the track published and sends nothing; the indicator stays on.
  async toggleMicrophone(): Promise<void> {
    if (!this.#room) return;
    try {
      await this.#room.localParticipant.setMuted('microphone', !this.micMuted);
    } catch (err) {
      this.error = describe(err); // forbidden: the server muted this microphone
    }
    this.#refresh();
  }

  async toggleCamera(): Promise<void> {
    if (!this.#room) return;
    try {
      await this.#room.localParticipant.setMuted('camera', !this.cameraOff);
    } catch (err) {
      this.error = describe(err);
    }
    this.#refresh();
  }

  async leave(): Promise<void> {
    if (this.status === 'connecting') this.status = 'disconnected';
    await this.#room?.disconnect();
  }

  #refresh(): void {
    const room = this.#room;
    if (!room) {
      this.tiles = [];
      return;
    }
    const me = room.localParticipant;
    this.tiles = [tileOf(me, `${this.#displayName} (you)`), ...[...room.remoteParticipants.values()].map((p) => tileOf(p))];
    this.micMuted = me.getPublication('microphone')?.muted ?? false;
    this.cameraOff = me.getPublication('camera')?.muted ?? false;
  }
}
