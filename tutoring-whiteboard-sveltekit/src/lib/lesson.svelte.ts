// The lesson as runes: Lesson holds the room and the whiteboard carried over
// room messages, and exposes $state that the page reads. Only the browser
// creates one (the lesson page has ssr = false), so the SDK never runs during
// server rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';

import { BOARD_TOPIC, EMPTY, POINTER_TOPIC, decode, decodePointer, pack, pointerPayload, reduce, type Board, type BoardMessage, type Stroke, type Tool } from './board.ts';

export type Role = 'tutor' | 'student';

/** What the server answered for a lesson link. */
export interface Seat {
  readonly room: string;
  readonly role: Role;
  readonly identity: string;
  readonly seat: string;
  readonly token: string;
}

/** What a tile needs to know about one participant. */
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

/** The link shape src/lib/server/lessons.ts makes: room, role, expiry, signature. */
export const LINK_RE = /^lesson-[0-9a-f]{12}\.(tutor|student)\.\d{10}\.[\w-]{43}$/;

/** The lesson link in a URL hash such as "#lesson=...", or null. */
export function linkFromHash(hash: string): string | null {
  const link = new URLSearchParams(hash.replace(/^#/, '')).get('lesson');
  return link && LINK_RE.test(link) ? link : null;
}

/** A line for the page. Errors of the SDK have a `code` to branch on. */
export function describeError(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

export function tileOf(p: Participant): Tile {
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    role: p.identity.startsWith('tutor-') ? 'tutor' : 'student',
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : p.getPublication('microphone')?.track, // your own sound is not played back
  };
}

/** POSTs JSON to one of the API routes and returns its answer, or throws its `error`. */
export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${path}: HTTP ${res.status}`);
  return data;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What sendInOrder needs of the room. */
export type Sender = Pick<Room, 'sendMessage'>;

/**
 * Board messages one after the other: the room allows 20 a second. Right
 * after messages open, a send can still be refused with not_connected: it is
 * tried again up to three times.
 */
export async function sendInOrder(room: Sender | undefined, payloads: string[], to?: string, pause = wait): Promise<void> {
  for (const [i, payload] of payloads.entries()) {
    if (i) await pause(80);
    for (let attempt = 0; ; attempt++) {
      try {
        await room?.sendMessage(payload, { topic: BOARD_TOPIC, to });
        break;
      } catch (err) {
        if (err instanceof PurpleumeError && err.code === 'not_connected' && attempt < 3) await pause(300);
        else break;
      }
    }
  }
}

export class Lesson {
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  seat = $state.raw<Seat>();
  tiles = $state.raw<readonly Tile[]>([]);
  board = $state.raw<Board>(EMPTY);
  pointer = $state.raw<Pointer | null>(null);
  state = $state<LessonState>('idle');
  error = $state('');
  leftReason = $state('');
  micMuted = $state(false);
  playbackBlocked = $state(false);
  /** While reconnecting the board is read-only: the other side would not get the strokes. */
  readOnly = $derived(this.state !== 'connected');

  #room: Room | undefined;
  #count = 0;
  #lastPointer = 0;
  readonly #link: string;

  constructor(link: string) {
    this.#link = link;
  }

  #fetchSeat(name: string, held?: string): Promise<Seat> {
    return post<Seat>('/api/token', { link: this.#link, name, seat: held });
  }

  #refresh(): void {
    const r = this.#room;
    if (!r) return;
    this.tiles = [tileOf(r.localParticipant), ...[...r.remoteParticipants.values()].map(tileOf)];
    this.micMuted = r.localParticipant.getPublication('microphone')?.muted ?? false;
  }

  #apply(m: BoardMessage): void {
    this.board = reduce(this.board, m);
  }

  #send(payloads: string[], to?: string): Promise<void> {
    return sendInOrder(this.#room, payloads, to);
  }

  // purpleume:excerpt start
  // Strokes, clears and page turns of the other side, a newcomer asking for
  // the board so far, and the other side's pointer.
  #onMessage(topic: string | undefined, payload: string, from: string | undefined): void {
    if (topic === POINTER_TOPIC) {
      const p = from ? decodePointer(payload) : null;
      if (p) this.pointer = { ...p, n: (this.pointer?.n ?? 0) + 1 };
      return;
    }
    if (topic !== BOARD_TOPIC) return;
    const m = decode(payload); // checked: it comes from another browser
    if (!m) return;
    if (m.t !== 'hello') return this.#apply(m);
    if (!from) return;
    // Everyone else answers, to the newcomer only; repeats are skipped by id.
    const b = this.board;
    void this.#send([...pack(b.strokes), JSON.stringify({ t: 'page', page: b.page })], from);
  }

  #listen(r: Room): void {
    for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
      r.on(event, () => this.#refresh());
    }
    r.on('message', (ev) => this.#onMessage(ev.topic, ev.payload, ev.from?.identity));
    // When messages open, and again after they reconnect, ask for the board
    // drawn meanwhile. Strokes already here are skipped by their id.
    r.on('messagesState', ({ state }) => {
      if (state === 'open') void this.#send([JSON.stringify({ t: 'hello' })]);
    });
    if (r.messagesState === 'open') void this.#send([JSON.stringify({ t: 'hello' })]);
  }
  // purpleume:excerpt end

  async join(name: string): Promise<void> {
    if (this.state !== 'idle') return;
    this.state = 'connecting';
    this.error = '';
    try {
      const seat = await this.#fetchSeat(name);
      this.seat = seat;
      // With getToken, the SDK fetches a new token for the same seat when it reconnects.
      const getToken = async () => (await this.#fetchSeat(name, seat.seat)).token;
      const r = await Room.connect(seat.token, { getToken, messages: true });
      if (this.state !== 'connecting') {
        await r.disconnect(); // the page was left while connecting
        return;
      }
      this.#room = r;
      r.on('reconnecting', () => (this.state = 'reconnecting'));
      r.on('reconnected', () => {
        this.state = 'connected';
        this.#refresh();
      });
      r.on('playbackBlocked', () => (this.playbackBlocked = true));
      r.on('disconnected', ({ reason, error }) => {
        this.#room = undefined;
        this.state = 'disconnected';
        this.leftReason = reason;
        if (error) this.error = describeError(error);
        this.tiles = [];
      });
      this.#listen(r);
      this.state = 'connected';
      this.#refresh();
      await r.localParticipant.publishCamera({ width: 640, height: 360 });
      await r.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      this.error = describeError(err);
      await this.#room?.disconnect();
      this.#room = undefined;
      this.state = 'disconnected';
    }
  }

  /** The pen is lifted: the stroke goes on the board and to the other side, whole. */
  finishStroke(points: number[], tool: Tool, color: string): void {
    if (!points.length || this.readOnly || !this.seat) return;
    const id = `${this.seat.identity.slice(-12)}-${Date.now().toString(36)}-${this.#count++}`;
    const stroke: Stroke = { id, page: this.board.page, tool, color, points };
    this.#apply({ t: 'strokes', s: [stroke] });
    void this.#send(pack([stroke]));
  }

  turn(page: number): void {
    const m: BoardMessage = { t: 'page', page };
    this.#apply(m);
    void this.#send([JSON.stringify(m)]);
  }

  clearPage(): void {
    const m: BoardMessage = { t: 'clear', page: this.board.page };
    this.#apply(m);
    void this.#send([JSON.stringify(m)]);
  }

  /** The live pointer: at most ten a second, and not kept anywhere. */
  sendPointer(x: number, y: number): void {
    const now = performance.now();
    const payload = pointerPayload(x, y, this.board.page);
    const r = this.#room;
    if (!payload || now - this.#lastPointer < 100 || r?.messagesState !== 'open') return;
    this.#lastPointer = now;
    r.sendMessage(payload, { topic: POINTER_TOPIC }).catch(() => {});
  }

  async toggleMicrophone(): Promise<void> {
    const r = this.#room;
    if (!r) return;
    try {
      await r.localParticipant.setMuted('microphone', !this.micMuted);
    } catch (err) {
      this.error = describeError(err);
    }
    this.#refresh();
  }

  resumePlayback(): void {
    void this.#room?.resumePlayback();
    this.playbackBlocked = false;
  }

  async leave(): Promise<void> {
    if (this.state === 'connecting') this.state = 'disconnected';
    await this.#room?.disconnect();
  }
}
