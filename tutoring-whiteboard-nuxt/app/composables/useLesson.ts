// useLesson: the lesson's room as refs and functions, and the whiteboard
// carried over room messages. Used only by LessonRoom.client.vue, which Nuxt
// renders in the browser alone, so the SDK is never loaded during server
// rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { computed, onBeforeUnmount, readonly, ref, shallowRef } from 'vue';

import { BOARD_TOPIC, EMPTY, POINTER_TOPIC, decode, decodePointer, pack, pointerPayload, reduce, type Board, type BoardMessage, type Stroke, type Tool } from '~/lib/board';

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

/** The link shape server/lib/lessons.ts makes: room, role, expiry, signature. */
export const LINK_RE = /^lesson-[0-9a-f]{12}\.(tutor|student)\.\d{10}\.[\w-]{43}$/;

/** The lesson link in a URL hash such as "#lesson=...", or null. */
export function linkFromHash(hash: string): string | null {
  const link = new URLSearchParams(hash.replace(/^#/, '')).get('lesson');
  return link && LINK_RE.test(link) ? link : null;
}

/** A line for the page. Errors of the SDK have a `code` to branch on. */
export function describeError(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  // $fetch errors carry the route's JSON answer in data.
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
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

export function useLesson(link: string) {
  // shallowRef: the SDK's Room changes in place and must not be wrapped in a deep proxy.
  const room = shallowRef<Room>();
  const seat = shallowRef<Seat>();
  const tiles = shallowRef<readonly Tile[]>([]);
  const state = ref<LessonState>('idle');
  const error = ref('');
  const leftReason = ref('');
  const micMuted = ref(false);
  const playbackBlocked = ref(false);
  const board = shallowRef<Board>(EMPTY);
  const pointer = shallowRef<Pointer | null>(null);
  /** While reconnecting the board is read-only: the other side would not get the strokes. */
  const readOnly = computed(() => state.value !== 'connected');
  let count = 0;
  let lastPointer = 0;

  async function fetchSeat(name: string, held?: string): Promise<Seat> {
    return $fetch<Seat>('/api/token', { method: 'POST', body: { link, name, seat: held } });
  }

  function refresh(): void {
    const r = room.value;
    if (!r) return;
    tiles.value = [tileOf(r.localParticipant), ...[...r.remoteParticipants.values()].map(tileOf)];
    micMuted.value = r.localParticipant.getPublication('microphone')?.muted ?? false;
  }

  function apply(m: BoardMessage): void {
    board.value = reduce(board.value, m);
  }

  const send = (payloads: string[], to?: string) => sendInOrder(room.value, payloads, to);

  // purpleume:excerpt start
  // Strokes, clears and page turns of the other side, a newcomer asking for
  // the board so far, and the other side's pointer.
  function onMessage(topic: string | undefined, payload: string, from: string | undefined): void {
    if (topic === POINTER_TOPIC) {
      const p = from ? decodePointer(payload) : null;
      if (p) pointer.value = { ...p, n: (pointer.value?.n ?? 0) + 1 };
      return;
    }
    if (topic !== BOARD_TOPIC) return;
    const m = decode(payload); // checked: it comes from another browser
    if (!m) return;
    if (m.t !== 'hello') return apply(m);
    if (!from) return;
    // Everyone else answers, to the newcomer only; repeats are skipped by id.
    const b = board.value;
    void send([...pack(b.strokes), JSON.stringify({ t: 'page', page: b.page })], from);
  }

  function listen(r: Room): void {
    for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
      r.on(event, refresh);
    }
    r.on('message', (ev) => onMessage(ev.topic, ev.payload, ev.from?.identity));
    // When messages open, and again after they reconnect, ask for the board
    // drawn meanwhile. Strokes already here are skipped by their id.
    r.on('messagesState', ({ state: s }) => {
      if (s === 'open') void send([JSON.stringify({ t: 'hello' })]);
    });
    if (r.messagesState === 'open') void send([JSON.stringify({ t: 'hello' })]);
  }
  // purpleume:excerpt end

  async function join(name: string): Promise<void> {
    if (state.value !== 'idle') return;
    state.value = 'connecting';
    error.value = '';
    try {
      seat.value = await fetchSeat(name);
      // With getToken, the SDK fetches a new token for the same seat when it reconnects.
      const getToken = async () => (await fetchSeat(name, seat.value!.seat)).token;
      const r = await Room.connect(seat.value.token, { getToken, messages: true });
      if (state.value !== 'connecting') {
        await r.disconnect(); // the page was left while connecting
        return;
      }
      room.value = r;
      r.on('reconnecting', () => (state.value = 'reconnecting'));
      r.on('reconnected', () => {
        state.value = 'connected';
        refresh();
      });
      r.on('playbackBlocked', () => (playbackBlocked.value = true));
      r.on('disconnected', ({ reason, error: err }) => {
        room.value = undefined;
        state.value = 'disconnected';
        leftReason.value = reason;
        if (err) error.value = describeError(err);
        tiles.value = [];
      });
      listen(r);
      state.value = 'connected';
      refresh();
      await r.localParticipant.publishCamera({ width: 640, height: 360 });
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      error.value = describeError(err);
      await room.value?.disconnect();
      room.value = undefined;
      state.value = 'disconnected';
    }
  }

  /** The pen is lifted: the stroke goes on the board and to the other side, whole. */
  function finishStroke(points: number[], tool: Tool, color: string): void {
    if (!points.length || readOnly.value || !seat.value) return;
    const id = `${seat.value.identity.slice(-12)}-${Date.now().toString(36)}-${count++}`;
    const stroke: Stroke = { id, page: board.value.page, tool, color, points };
    apply({ t: 'strokes', s: [stroke] });
    void send(pack([stroke]));
  }

  function turn(page: number): void {
    const m: BoardMessage = { t: 'page', page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  function clearPage(): void {
    const m: BoardMessage = { t: 'clear', page: board.value.page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  /** The live pointer: at most ten a second, and not kept anywhere. */
  function sendPointer(x: number, y: number): void {
    const now = performance.now();
    const payload = pointerPayload(x, y, board.value.page);
    const r = room.value;
    if (!payload || now - lastPointer < 100 || r?.messagesState !== 'open') return;
    lastPointer = now;
    r.sendMessage(payload, { topic: POINTER_TOPIC }).catch(() => {});
  }

  async function toggleMicrophone(): Promise<void> {
    const r = room.value;
    if (!r) return;
    try {
      await r.localParticipant.setMuted('microphone', !micMuted.value);
    } catch (err) {
      error.value = describeError(err);
    }
    refresh();
  }

  function resumePlayback(): void {
    void room.value?.resumePlayback();
    playbackBlocked.value = false;
  }

  async function leave(): Promise<void> {
    if (state.value === 'connecting') state.value = 'disconnected';
    await room.value?.disconnect();
  }

  // Navigating away (Leave, the back button, another page) leaves the room.
  onBeforeUnmount(() => void leave());

  return {
    seat,
    tiles,
    state: readonly(state),
    error: readonly(error),
    leftReason: readonly(leftReason),
    micMuted: readonly(micMuted),
    playbackBlocked: readonly(playbackBlocked),
    board,
    pointer,
    readOnly,
    join,
    finishStroke,
    turn,
    clearPage,
    sendPointer,
    toggleMicrophone,
    resumePlayback,
    leave,
  };
}

export type Lesson = ReturnType<typeof useLesson>;
