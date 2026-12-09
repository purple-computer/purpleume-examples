// ChatService: searching, the call, Next, Report and the text chat. It is the
// one place that talks to @purpleume/rtc and to the functions in api/, and it
// turns everything into signals that ChatComponent reads.
//
// Provided by ChatComponent (providers: [ChatService]), so leaving the page
// destroys it, which leaves the call and the queue.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';
import { firstValueFrom } from 'rxjs';

export type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';
export interface Line {
  readonly from: 'you' | 'them';
  readonly text: string;
}
/** What a tile shows of one participant. */
export interface TileState {
  readonly video: Track | undefined;
  readonly audio: Track | undefined;
  /** purpleUMe flagged this camera: the SDK blurs or blacks it out by itself. */
  readonly flagged: boolean;
}

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

/** How long to wait for the other person to join the room before moving on. */
export const PEER_TIMEOUT_MS = 15_000;
export const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this site reached its monthly spending limit. Try again later.';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export function message(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
  return err instanceof Error ? err.message : String(err);
}

/** Why the other person is gone, by the participantLeft reason. */
export function leftNote(reason: string | undefined): string {
  return reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The other person was removed.' : 'The other person left.';
}

function tileOf(p: Participant | undefined): TileState {
  const camera = p?.getPublication('camera');
  const mic = p?.getPublication('microphone');
  return {
    video: camera?.track && !camera.muted ? camera.track : undefined,
    audio: p && !p.isLocal ? mic?.track : undefined, // you do not hear yourself
    flagged: camera?.moderation === 'flagged',
  };
}

@Injectable()
export class ChatService {
  readonly #http = inject(HttpClient);
  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  #generation = 0;
  #room: Room | undefined;

  readonly phase = signal<Phase>('idle');
  readonly note = signal('');
  readonly lines = signal<readonly Line[]>([]);
  readonly reconnecting = signal(false);
  readonly peerHere = signal(false);
  readonly stranger = signal<TileState>(tileOf(undefined));
  readonly me = signal<TileState>(tileOf(undefined));
  readonly canSend = signal(false);
  readonly playbackBlocked = signal(false);
  /** The account's moderation is paused: no video is analysed until it resumes. */
  readonly moderationPaused = signal(false);
  readonly inCall = computed(() => this.phase() === 'connecting' || this.phase() === 'talking');

  constructor() {
    // Closing the page leaves the queue too.
    const leave = () => navigator.sendBeacon('/api/leave');
    window.addEventListener('pagehide', leave);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pagehide', leave);
      ++this.#generation;
      void this.#hangUp();
    });
  }

  start(): void {
    void this.#search(++this.#generation, '');
  }

  next(why = 'You skipped.'): Promise<void> {
    return this.#next(why);
  }

  stop(): Promise<void> {
    return this.#stopWith('');
  }

  async report(): Promise<void> {
    const ok = await firstValueFrom(this.#http.post('/api/report', null)).then(
      () => true,
      () => false,
    );
    await this.#next(ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
  }

  /** Sends a chat line on the "chat" topic. */
  async send(text: string): Promise<void> {
    const room = this.#room;
    if (!room || !text.trim()) return;
    try {
      // Right after the message channel opens, the first send can still
      // answer not_connected: try once more a moment later.
      await room.sendMessage(text, { topic: 'chat' }).catch(async (err: unknown) => {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
        await sleep(500);
        return room.sendMessage(text, { topic: 'chat' });
      });
      this.lines.update((l) => [...l, { from: 'you', text }]);
    } catch (err) {
      this.note.set(`The message was not sent: ${message(err)}`);
    }
  }

  async resumePlayback(): Promise<void> {
    await this.#room?.resumePlayback();
    this.#refresh();
  }

  async #post<T>(path: string): Promise<{ status: number; body: T | null }> {
    try {
      return { status: 200, body: await firstValueFrom(this.#http.post<T>(path, null)) };
    } catch (err) {
      if (err instanceof HttpErrorResponse) return { status: err.status, body: err.error as T | null };
      throw err;
    }
  }

  // With getToken, the SDK can fetch a new token when it has to reconnect.
  async #getToken(): Promise<string> {
    const { status, body } = await this.#post<{ token?: string; error?: string }>('/api/token');
    if (status !== 200 || !body?.token) throw new Error(body?.error ?? `The server answered ${status}.`);
    return body.token;
  }

  async #search(gen: number, why: string): Promise<void> {
    this.lines.set([]);
    this.note.set(why);
    this.phase.set('searching');
    while (gen === this.#generation) {
      const { status, body } = await this.#post<{ status?: string; token?: string; error?: string }>('/api/match');
      if (gen !== this.#generation) return;
      if (status === 403) return this.#stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
      if (status === 429) {
        await sleep(5000);
        continue;
      }
      if (status !== 200) return this.#stopWith(body?.error ?? `The server answered ${status}.`);
      if (body?.status === 'matched' && body.token) return this.#connect(gen, body.token);
      await sleep(1000);
    }
  }

  async #connect(gen: number, token: string): Promise<void> {
    this.phase.set('connecting');
    let room: Room;
    try {
      room = await Room.connect(token, { getToken: () => this.#getToken(), messages: true });
    } catch (err) {
      if (gen !== this.#generation) return;
      if (spendingLimit(err)) return this.#stopWith(SPENDING_LIMIT_NOTE);
      return this.#next(`Could not connect: ${message(err)}`);
    }
    if (gen !== this.#generation) {
      await room.disconnect();
      return;
    }
    this.#room = room;

    const refresh = () => this.#refresh();
    for (const event of REFRESH_ON) room.on(event, refresh);
    room.on('participantJoined', () => this.phase.set('talking'));
    room.on('participantLeft', ({ reason }) => {
      if (gen === this.#generation) void this.#next(leftNote(reason));
    });
    room.on('message', ({ payload, from }) => {
      if (from) this.lines.update((l) => [...l, { from: 'them', text: payload }]);
    });
    room.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      // The room was closed because your purpleUMe account reached its
      // spending limit: searching again would not help.
      if (spendingLimit(error)) return void this.#stopWith(SPENDING_LIMIT_NOTE);
      // Removed by the server: reported, or flagged by moderation.
      if (reason === 'kicked') return void this.#stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
      void this.#next(`The call ended: ${reason}.`);
    });

    this.phase.set(room.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    this.#refresh();
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen !== this.#generation) return;
      return this.#stopWith(`Camera or microphone: ${message(err)}`);
    }
    this.#refresh();

    // The other person may have closed the page just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === this.#generation && room.remoteParticipants.size === 0) void this.#next('The other person did not connect.');
  }

  async #next(why: string): Promise<void> {
    const gen = ++this.#generation;
    await this.#hangUp();
    if (gen === this.#generation) void this.#search(gen, why);
  }

  async #stopWith(why: string): Promise<void> {
    ++this.#generation;
    await this.#hangUp();
    this.note.set(why);
    this.phase.set('stopped');
  }

  async #hangUp(): Promise<void> {
    const room = this.#room;
    this.#room = undefined;
    this.#refresh();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (room) await room.disconnect();
    await this.#post('/api/leave');
  }

  // SDK event handlers update signals; templates refresh without zone.js.
  #refresh(): void {
    const room = this.#room;
    const peer = room ? [...room.remoteParticipants.values()][0] : undefined;
    this.peerHere.set(peer !== undefined);
    this.stranger.set(tileOf(peer));
    this.me.set(tileOf(room?.localParticipant));
    this.reconnecting.set(room?.state === 'reconnecting');
    this.canSend.set(room !== undefined && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages);
    this.playbackBlocked.set((room?.playbackBlockedElements.length ?? 0) > 0);
    const people = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
    this.moderationPaused.set(people.some((p) => p.getPublication('camera')?.moderation === 'paused'));
  }
}
