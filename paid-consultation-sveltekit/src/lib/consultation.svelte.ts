// One booking as runes, for either side: its status, a clock for the
// countdown, and the call. Only the browser creates one (in onMount), so the
// SDK never runs during server rendering.
import { PurpleumeError, Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';

import { ApiError, call, errorText } from './api.ts';
import { tokenError } from './booking.ts';
import type { BookingView } from '#lib/server/views.ts';

export type Role = 'consultant' | 'client';

/** What a tile shows for one participant. */
export interface Tile {
  identity: string;
  isLocal: boolean;
  video: Track | undefined;
  audio: Track | undefined;
  /** The moderation state of the camera: none, pending, ok, flagged, paused... */
  moderation: string;
}

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  return {
    identity: p.identity,
    isLocal: p.isLocal,
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : p.getPublication('microphone')?.track,
    // purpleUMe blurs or blacks out flagged video by itself (see the README);
    // the page only puts words next to it.
    moderation: camera?.moderation ?? 'none',
  };
}

// The room changes in place. These are the events after which the page has
// something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'playbackBlocked',
];

export const SPENDING_LIMIT_NOTE: Record<Role, string> = {
  consultant: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the consultant.',
};

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export class Consultation {
  view = $state.raw<BookingView | null>(null);
  error = $state('');
  note = $state('');
  now = $state(Date.now());
  joining = $state(false);
  inCall = $state(false);
  reconnecting = $state(false);
  soundBlocked = $state(false);
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  peer = $state.raw<Tile>();
  self = $state.raw<Tile>();

  readonly #base: string;
  readonly #role: Role;
  #room: Room | undefined;
  // The server's clock minus this computer's, so that the countdown is right
  // even when this computer's clock is not.
  #skew = 0;
  #poll: ReturnType<typeof setTimeout> | undefined;
  #tick: ReturnType<typeof setInterval> | undefined;
  #stopped = false;

  constructor(bookingId: string, role: Role) {
    this.#base = `/api/bookings/${bookingId}`;
    this.#role = role;
  }

  /** While moderation is paused (the Free plan's monthly limit, or a sign-up under review) no video is analysed. */
  get moderationPaused(): boolean {
    return this.peer?.moderation === 'paused' || this.self?.moderation === 'paused';
  }

  /** Starts asking for the status and ticking the clock. */
  start(): void {
    void this.#loop();
    this.#tick = setInterval(() => {
      this.now = Date.now() + this.#skew;
      // At the end the page leaves by itself. The server closes the room as
      // well (src/lib/server/close-rooms.ts), for anyone whose page does not.
      if (this.#room && this.view && this.now >= this.view.end) {
        void this.leave();
        this.note = 'The consultation has ended.';
      }
    }, 1000);
  }

  /** Stops everything and leaves the call: the page is going away. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#poll);
    clearInterval(this.#tick);
    void this.leave();
  }

  async #load(): Promise<void> {
    try {
      const body = await call<BookingView>('GET', `${this.#base}?as=${this.#role}`);
      this.#skew = body.now - Date.now();
      this.view = body;
      this.error = '';
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 429)) this.error = errorText(err);
    }
  }

  // Asked often while the payment is pending (the webhook may arrive any
  // second), and every 20 seconds after that. Each request also lets the
  // server close rooms whose time is over.
  async #loop(): Promise<void> {
    await this.#load();
    if (!this.#stopped) this.#poll = setTimeout(() => void this.#loop(), this.view?.status === 'pending' ? 3000 : 20_000);
  }

  // The SDK calls it again by itself (getToken) when it has to reconnect.
  #getToken = async (): Promise<string> => {
    try {
      return (await call<{ token: string }>('POST', `${this.#base}/token?as=${this.#role}`)).token;
    } catch (err) {
      throw new Error(err instanceof ApiError ? tokenError(err.code, err.status) : errorText(err));
    }
  };

  #refresh(): void {
    const r = this.#room;
    const other = r ? [...r.remoteParticipants.values()][0] : undefined;
    this.peer = other ? tileOf(other) : undefined;
    this.self = r ? tileOf(r.localParticipant) : undefined;
    this.soundBlocked = (r?.playbackBlockedElements.length ?? 0) > 0;
    this.reconnecting = r?.state === 'reconnecting';
  }

  async join(): Promise<void> {
    if (this.#room || this.joining) return;
    this.joining = true;
    this.note = '';
    try {
      const r = await Room.connect(await this.#getToken(), { getToken: this.#getToken });
      if (this.#stopped) return void (await r.disconnect()); // the page was left meanwhile
      this.#room = r;
      this.inCall = true;
      for (const event of REFRESH_ON) r.on(event, () => this.#refresh());
      r.on('reconnecting', () => (this.reconnecting = true));
      r.on('reconnected', () => this.#refresh());
      r.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.inCall = false;
        this.#refresh();
        if (spendingLimit(error)) this.note = SPENDING_LIMIT_NOTE[this.#role];
        else if (reason === 'room_closed') this.note = 'The consultation has ended.';
        else if (reason !== 'client_initiated') this.note = `The call ended: ${reason}.`;
      });
      this.#refresh();
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      if (spendingLimit(err)) this.note = SPENDING_LIMIT_NOTE[this.#role];
      else this.note = err instanceof PurpleumeError ? `${err.code}: ${err.message}` : errorText(err);
    } finally {
      this.joining = false;
    }
  }

  async leave(): Promise<void> {
    const r = this.#room;
    this.#room = undefined;
    this.inCall = false;
    this.#refresh();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
  }

  async resumeSound(): Promise<void> {
    await this.#room?.resumePlayback();
    this.#refresh();
  }
}
