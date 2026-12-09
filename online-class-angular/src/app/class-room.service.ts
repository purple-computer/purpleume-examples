// ClassRoomService: the one place that talks to @purpleume/rtc. The teacher's
// and the student's views each provide their own instance (providers:
// [ClassRoomService]), so Angular destroys it, and leaves the room, with the view.
//
// The room object changes in place. The service counts the events after which
// the page has something new to show in the `version` signal; computed()
// signals and templates read it, so they update without zone.js.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type RoomEventName, type TrackPublication } from '@purpleume/rtc';
import { firstValueFrom } from 'rxjs';

/** A chat line. Angular renders it as text, never as HTML. */
export interface Line {
  readonly who: string;
  readonly text: string;
  readonly mine: boolean;
}

/** The events after which the page has something new to show. */
export const REFRESH_ON: readonly RoomEventName[] = [
  'participantJoined',
  'participantLeft',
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

export const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';

/** A sentence for a caught error. */
export function message(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
  return err instanceof Error ? err.message : String(err);
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/** The words next to a video that purpleUMe blurred or blacked out by itself. */
export function concealed(publication: TrackPublication | undefined, isLocal: boolean): string {
  if (publication?.moderation !== 'flagged') return '';
  return isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
}

@Injectable()
export class ClassRoomService {
  readonly #http = inject(HttpClient);
  // Two connections with the same identity replace each other, so a join
  // waits until the one before it has connected (or failed).
  #queue: Promise<unknown> = Promise.resolve();

  readonly room = signal<Room | null>(null);
  /** Goes up after every room event that changes what the page shows. */
  readonly version = signal(0);
  readonly lines = signal<readonly Line[]>([]);
  readonly note = signal('');

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.hangUp());
  }

  refresh(): void {
    this.version.update((n) => n + 1);
  }

  /** Asks this app's token function. It decides the room, the identity and the grants. */
  async getToken(): Promise<string> {
    const { token } = await firstValueFrom(this.#http.post<{ token: string }>('/api/token', null));
    return token;
  }

  /**
   * Connects with a new token. Resolves with the room, or null when `wanted()`
   * turned false meanwhile (a newer join or a leave came first).
   */
  connect(wanted: () => boolean): Promise<Room | null> {
    const run = this.#queue.then(async () => {
      if (!wanted()) return null;
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const room = await Room.connect(await this.getToken(), { messages: true, getToken: () => this.getToken() });
      if (!wanted()) {
        await room.disconnect();
        return null;
      }
      for (const event of REFRESH_ON) room.on(event, () => this.refresh());
      this.room.set(room);
      this.refresh();
      return room;
    });
    this.#queue = run.catch(() => null);
    return run;
  }

  async hangUp(): Promise<void> {
    const room = this.room();
    this.room.set(null);
    await room?.disconnect();
  }

  /** The browser posts with the session cookie; the answer is JSON or nothing. */
  post<T = unknown>(path: string, body: unknown = null): Promise<T> {
    return firstValueFrom(this.#http.post<T>(path, body));
  }

  /**
   * Sends a message. Right after the messages channel opens, a send can still
   * answer `not_connected`; the first one is tried again for a few seconds.
   */
  async send(payload: string, options: { topic: string; to?: string }): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const room = this.room();
      if (!room) throw new Error('not in the class');
      try {
        await room.sendMessage(payload, options);
        return;
      } catch (err) {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) throw err;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  async sendChat(text: string): Promise<void> {
    if (!text.trim()) return;
    try {
      await this.send(text, { topic: 'chat' });
      this.lines.update((l) => [...l, { who: 'You', text, mine: true }]);
    } catch (err) {
      this.note.set(`The message was not sent: ${message(err)}`);
    }
  }

  addLine(line: Line): void {
    this.lines.update((l) => [...l, line]);
  }

  /** Mutes or unmutes your microphone. */
  async toggleMicrophone(): Promise<void> {
    const room = this.room();
    const mic = room?.localParticipant.getPublication('microphone');
    if (!room || !mic) return;
    try {
      await room.localParticipant.setMuted('microphone', !mic.muted);
    } catch (err) {
      // The server has muted the microphone (the teacher stopped you speaking):
      // only the server can lift that, so unmuting is refused.
      this.note.set(err instanceof PurpleumeError && err.code === 'forbidden' ? MUTED_BY_TEACHER : `Microphone: ${message(err)}`);
    }
    this.refresh();
  }

  /**
   * The account's moderation is paused (the Free plan's monthly limit, or a
   * sign-up under review): no video is analysed until it resumes.
   */
  moderationPaused(): boolean {
    this.version();
    const room = this.room();
    if (!room) return false;
    const people = [room.localParticipant, ...room.remoteParticipants.values()];
    return people.some((p) => p.getPublication('camera')?.moderation === 'paused' || p.getPublication('screen')?.moderation === 'paused');
  }

  async resumePlayback(): Promise<void> {
    await this.room()?.resumePlayback();
    this.refresh();
  }
}
