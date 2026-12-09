// LessonRoomService: the one place that talks to @purpleume/rtc. It owns the
// lesson's room, turns its events into signals, and carries the whiteboard
// over room messages. The lesson component provides it, so each lesson view
// gets its own instance, and Angular destroys it, and leaves, with the view.
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';

import { BOARD_TOPIC, EMPTY, POINTER_TOPIC, decode, decodePointer, pack, pointerPayload, reduce, type Board, type BoardMessage, type Stroke, type Tool } from './board';
import { LessonApi, messageOf, type Role, type Seat } from './lesson-api';

export interface Tile {
  readonly identity: string;
  readonly name: string;
  readonly role: Role;
  readonly isLocal: boolean;
  readonly camera: Track | undefined;
  readonly microphone: Track | undefined;
}

export type LessonState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** The other side's pointer: the newest position only, never stored. */
export interface Pointer {
  readonly x: number;
  readonly y: number;
  readonly page: number;
  /** Changes with every position, so the template can restart the fade. */
  readonly n: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A line for the page. Errors of the SDK have a `code` to branch on. */
export function describe(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : messageOf(err);
}

function tileOf(p: Participant): Tile {
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    role: p.identity.startsWith('tutor-') ? 'tutor' : 'student',
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : p.getPublication('microphone')?.track, // your own sound is not played back
  };
}

@Injectable()
export class LessonRoomService {
  readonly #api = inject(LessonApi);
  #room: Room | undefined;
  #seat: Seat | undefined;
  #count = 0;
  #lastPointer = 0;

  readonly state = signal<LessonState>('idle');
  readonly seat = signal<Seat | undefined>(undefined);
  readonly tiles = signal<readonly Tile[]>([]);
  readonly error = signal('');
  readonly leftReason = signal('');
  readonly micMuted = signal(false);
  readonly playbackBlocked = signal(false);
  readonly board = signal<Board>(EMPTY);
  readonly pointer = signal<Pointer | null>(null);
  /** While reconnecting the board is read-only: the other side would not get the strokes. */
  readonly readOnly = computed(() => this.state() !== 'connected');

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.leave());
  }

  async join(link: string, name: string): Promise<void> {
    if (this.state() !== 'idle') return;
    this.state.set('connecting');
    this.error.set('');
    try {
      this.#seat = await this.#api.token(link, name);
      this.seat.set(this.#seat);
      // With getToken, the SDK fetches a new token for the same seat when it reconnects.
      const getToken = async () => (await this.#api.token(link, name, this.#seat!.seat)).token;
      const room = await Room.connect(this.#seat.token, { getToken, messages: true });
      if (this.state() !== 'connecting') {
        await room.disconnect(); // left while connecting
        return;
      }
      this.#room = room;
      this.#listen(room);
      this.state.set('connected');
      this.#refresh();
      await room.localParticipant.publishCamera({ width: 640, height: 360 });
      await room.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      this.error.set(describe(err));
      await this.#room?.disconnect();
      this.#room = undefined;
      this.state.set('disconnected');
    }
  }

  #listen(room: Room): void {
    const refresh = () => this.#refresh();
    for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
      room.on(event, refresh);
    }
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
      this.tiles.set([]);
    });
    room.on('message', (ev) => this.#onMessage(ev.topic, ev.payload, ev.from?.identity));
    // When messages open, and again after they reconnect, ask for the board
    // drawn meanwhile. Strokes already here are skipped by their id.
    room.on('messagesState', ({ state }) => {
      if (state === 'open') void this.#send([JSON.stringify({ t: 'hello' })]);
    });
    if (room.messagesState === 'open') void this.#send([JSON.stringify({ t: 'hello' })]);
  }

  /** The pen is lifted: the stroke goes on the board and to the other side, whole. */
  finishStroke(points: number[], tool: Tool, color: string): void {
    if (!points.length || this.readOnly() || !this.#seat) return;
    const id = `${this.#seat.identity.slice(-12)}-${Date.now().toString(36)}-${this.#count++}`;
    const stroke: Stroke = { id, page: this.board().page, tool, color, points };
    this.#apply({ t: 'strokes', s: [stroke] });
    void this.#send(pack([stroke]));
  }

  // purpleume:excerpt start
  // Strokes, clears and page turns of the other side, a newcomer asking for
  // the board so far, and the other side's pointer.
  #onMessage(topic: string | undefined, payload: string, from: string | undefined): void {
    if (topic === POINTER_TOPIC) {
      const p = from ? decodePointer(payload) : null;
      if (p) this.pointer.set({ ...p, n: (this.pointer()?.n ?? 0) + 1 });
      return;
    }
    if (topic !== BOARD_TOPIC) return;
    const m = decode(payload); // checked: it comes from another browser
    if (!m) return;
    if (m.t !== 'hello') return this.#apply(m);
    if (!from) return;
    // Everyone else answers, to the newcomer only; repeats are skipped by id.
    const b = this.board();
    void this.#send([...pack(b.strokes), JSON.stringify({ t: 'page', page: b.page })], from);
  }

  /** Board messages one after the other: the room allows 20 a second. */
  async #send(payloads: string[], to?: string): Promise<void> {
    for (const [i, payload] of payloads.entries()) {
      if (i) await wait(80);
      for (let attempt = 0; ; attempt++) {
        try {
          await this.#room?.sendMessage(payload, { topic: BOARD_TOPIC, to });
          break;
        } catch (err) {
          // Right after messages open, a send can still be refused: try again shortly.
          if (err instanceof PurpleumeError && err.code === 'not_connected' && attempt < 3) await wait(300);
          else break;
        }
      }
    }
  }
  // purpleume:excerpt end

  #apply(m: BoardMessage): void {
    this.board.update((b) => reduce(b, m));
  }

  turn(page: number): void {
    const m: BoardMessage = { t: 'page', page };
    this.#apply(m);
    void this.#send([JSON.stringify(m)]);
  }

  clearPage(): void {
    const m: BoardMessage = { t: 'clear', page: this.board().page };
    this.#apply(m);
    void this.#send([JSON.stringify(m)]);
  }

  /** The live pointer: at most ten a second, and not kept anywhere. */
  sendPointer(x: number, y: number): void {
    const now = performance.now();
    const payload = pointerPayload(x, y, this.board().page);
    if (!payload || now - this.#lastPointer < 100 || this.#room?.messagesState !== 'open') return;
    this.#lastPointer = now;
    this.#room.sendMessage(payload, { topic: POINTER_TOPIC }).catch(() => {});
  }

  async toggleMicrophone(): Promise<void> {
    if (!this.#room) return;
    try {
      await this.#room.localParticipant.setMuted('microphone', !this.micMuted());
    } catch (err) {
      this.error.set(describe(err));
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
    this.tiles.set([tileOf(room.localParticipant), ...[...room.remoteParticipants.values()].map(tileOf)]);
    this.micMuted.set(room.localParticipant.getPublication('microphone')?.muted ?? false);
  }
}
