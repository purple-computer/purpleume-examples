// EventRoomService: the one place that talks to @purpleume/rtc. It owns the
// webinar's room, turns its events into signals, and carries the Q&A over
// room messages. The stage and watch pages each provide it, so Angular
// destroys it, and leaves the room, with the page.
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';

import { MAX_QUESTION, addOnce, applyVotes, byVotes, isPresenter, parseQuestion, parseStage, parseVotes, type Incoming, type Role, type StageQuestion } from './qa';
import { WebinarApi, messageOf } from './webinar-api';

export interface Tile {
  readonly identity: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly camera: Track | undefined;
  readonly microphone: Track | undefined;
}

export type EventState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A line for the page. Errors of the SDK have a `code` to branch on. */
export function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : messageOf(err);
}

function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: p.isLocal ? undefined : p.getPublication('microphone')?.track, // you do not hear yourself
  };
}

@Injectable()
export class EventRoomService {
  readonly #api = inject(WebinarApi);
  #room: Room | undefined;
  #role: Role = 'attendee';

  readonly state = signal<EventState>('idle');
  readonly error = signal('');
  readonly note = signal('');
  readonly leftReason = signal('');
  /** Presenters' cameras, you first when you present. */
  readonly presenters = signal<readonly Tile[]>([]);
  /** The slides: the first presenter's screen share. */
  readonly slides = signal<Track | undefined>(undefined);
  readonly sharing = signal(false);
  readonly people = signal(0);
  readonly canAsk = signal(false);
  readonly playbackBlocked = signal(false);
  /** Questions waiting for approval: presenters only. */
  readonly incoming = signal<readonly Incoming[]>([]);
  readonly #onStage = signal<readonly StageQuestion[]>([]);
  readonly onStage = computed(() => byVotes(this.#onStage()));

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.leave());
  }

  async join(role: Role): Promise<void> {
    if (this.state() !== 'idle') return;
    this.#role = role;
    this.state.set('connecting');
    try {
      // With getToken, the SDK asks the server for a new token when it reconnects.
      const getToken = () => this.#api.token();
      const room = await Room.connect(await getToken(), { getToken, messages: true });
      if (this.state() !== 'connecting') return void (await room.disconnect()); // left while connecting
      this.#room = room;
      this.#listen(room);
      this.state.set('connected');
      this.#refresh();
      // Questions approved before this page joined; later ones arrive as messages.
      for (const q of await this.#api.stage().catch(() => [])) this.#onStage.update((l) => addOnce(l, q));
      if (role === 'presenter') {
        try {
          await room.localParticipant.publishCamera();
          await room.localParticipant.publishMicrophone();
        } catch (err) {
          this.note.set(`Camera or microphone: ${describe(err)}`);
        }
        this.#refresh();
      }
    } catch (err) {
      this.error.set(describe(err));
      this.state.set('disconnected');
    }
  }

  #listen(room: Room): void {
    const refresh = () => this.#refresh();
    for (const e of ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'messagesState'] as const) room.on(e, refresh);
    room.on('reconnecting', () => this.state.set('reconnecting'));
    room.on('reconnected', () => {
      this.state.set('connected');
      this.#refresh();
    });
    room.on('playbackBlocked', () => this.playbackBlocked.set(true));
    room.on('disconnected', ({ reason, error }) => {
      this.#room = undefined;
      this.state.set('disconnected');
      this.leftReason.set(reason);
      if (error) this.error.set(describe(error));
      this.presenters.set([]);
      this.slides.set(undefined);
    });
    room.on('message', ({ topic, payload, from, participant }) => {
      // Questions come from attendees, sent to the presenters only (see ask).
      if (topic === 'question' && from && this.#role === 'presenter') {
        const q = parseQuestion(payload, from.identity, participant?.name ?? from.identity);
        if (q) this.incoming.update((l) => addOnce(l, q));
      }
      // Stage and votes come from the server only, so they carry no `from`.
      // A message with a `from` was sent by a browser and is ignored here.
      if (topic === 'stage' && !from) {
        const q = parseStage(payload);
        if (q) {
          this.#onStage.update((l) => addOnce(l, q));
          this.incoming.update((l) => l.filter((x) => x.key !== q.key));
        }
      }
      if (topic === 'votes' && !from) {
        const v = parseVotes(payload);
        if (v) this.#onStage.update((l) => applyVotes(l, v));
      }
    });
  }

  /** An attendee's question, to the presenters only: other attendees never see unapproved text. */
  async ask(text: string): Promise<boolean> {
    const room = this.#room;
    if (!room) return false;
    const to = [...room.remoteParticipants.values()].filter((p) => isPresenter(p.identity)).map((p) => p.identity).slice(0, 16);
    if (to.length === 0) {
      this.note.set('No presenter is in the room yet.');
      return false;
    }
    const payload = JSON.stringify({ id: crypto.randomUUID().slice(0, 8), text: text.slice(0, MAX_QUESTION) });
    for (let attempt = 0; ; attempt++) {
      try {
        await room.sendMessage(payload, { topic: 'question', to });
        this.note.set('Your question was sent to the presenters.');
        return true;
      } catch (err) {
        // Right after messages open, a send can still be refused: try again shortly.
        if (err instanceof PurpleumeError && err.code === 'not_connected' && attempt < 3) await wait(300);
        else {
          this.note.set(`The question was not sent: ${describe(err)}`);
          return false;
        }
      }
    }
  }

  /** A presenter approves: the server keeps it and sends it to everyone. */
  async approve(q: Incoming): Promise<void> {
    try {
      await this.#api.approve(q);
    } catch (err) {
      this.note.set(`Not approved: ${messageOf(err)}`);
    }
  }

  dismiss(key: string): void {
    this.incoming.update((l) => l.filter((x) => x.key !== key));
  }

  async upvote(key: string): Promise<void> {
    try {
      await this.#api.vote(key);
    } catch (err) {
      this.note.set(messageOf(err));
    }
  }

  /** From a click: the browser asks which tab or window to share. */
  async toggleSlides(): Promise<void> {
    const local = this.#room?.localParticipant;
    if (!local) return;
    try {
      if (local.getPublication('screen')) await local.unpublish('screen');
      else await local.publishScreen();
    } catch (err) {
      this.note.set(`Share slides: ${describe(err)}`);
    }
    this.#refresh();
  }

  resumePlayback(): void {
    void this.#room?.resumePlayback();
    this.playbackBlocked.set(false);
  }

  async leave(): Promise<void> {
    if (this.state() === 'connecting') this.state.set('disconnected');
    await this.#room?.disconnect();
  }

  #refresh(): void {
    const room = this.#room;
    if (!room) return;
    const everyone: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
    const presenters = everyone.filter((p) => isPresenter(p.identity));
    this.presenters.set(presenters.map(tileOf));
    this.slides.set(presenters.map((p) => p.getPublication('screen')?.track).find((t) => t));
    this.sharing.set(!!room.localParticipant.getPublication('screen'));
    this.people.set(everyone.length);
    this.canAsk.set(room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages);
  }
}
