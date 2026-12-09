// Searching, the call, Next, Report and the text chat, with @purpleume/rtc.
// The server (src/routes/api) decides who meets whom; this class only asks it
// and keeps what the page shows in runes. Only the browser creates one (in
// onMount), so the SDK never runs during server rendering.
import { PurpleumeError, Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';

export type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';
export type Line = { id: number; from: 'you' | 'them'; text: string };

/** What a tile shows of one person. */
export interface View {
  video: Track | undefined;
  audio: Track | undefined;
  /** purpleUMe blurs or blacks out flagged video by itself; this is only the words next to it. */
  flagged: boolean;
  isLocal: boolean;
}

/** Everything the page reads of the room, rebuilt after each room event. */
export interface Snapshot {
  peer: View | undefined;
  local: View | undefined;
  hasPeer: boolean;
  reconnecting: boolean;
  /** The account's moderation is paused: no video is analysed until it resumes. */
  moderationPaused: boolean;
  playbackBlocked: boolean;
  canSend: boolean;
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

const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this site reached its monthly spending limit. Try again later.';
const EMPTY: Snapshot = { peer: undefined, local: undefined, hasPeer: false, reconnecting: false, moderationPaused: false, playbackBlocked: false, canSend: false };

export function viewOf(p: Participant | undefined): View | undefined {
  if (!p) return undefined;
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  return {
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : microphone?.track,
    flagged: camera?.moderation === 'flagged',
    isLocal: p.isLocal,
  };
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

/** Why the other person is gone, from the reason of participantLeft. */
export function leftNote(reason: string | undefined): string {
  return reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The other person was removed.' : 'The other person left.';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const post = (path: string) => fetch(path, { method: 'POST' });

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = (await res.json()) as { token?: string; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  return body.token;
}

export class RandomChat {
  phase = $state<Phase>('idle');
  note = $state('');
  lines = $state<Line[]>([]);
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  view = $state.raw<Snapshot>(EMPTY);
  inRoom = $state(false);

  #room: Room | null = null;
  #lineId = 0;
  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  #generation = 0;

  #refresh(): void {
    const r = this.#room;
    this.inRoom = r !== null;
    if (!r) {
      this.view = EMPTY;
      return;
    }
    const peer = [...r.remoteParticipants.values()][0];
    const people = [r.localParticipant, ...r.remoteParticipants.values()];
    this.view = {
      peer: viewOf(peer),
      local: viewOf(r.localParticipant),
      hasPeer: peer !== undefined,
      reconnecting: r.state === 'reconnecting',
      moderationPaused: people.some((p) => p.getPublication('camera')?.moderation === 'paused'),
      playbackBlocked: r.playbackBlockedElements.length > 0,
      canSend: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
    };
  }

  async #hangUp(): Promise<void> {
    const r = this.#room;
    this.#room = null;
    this.#refresh();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    await post('/api/leave');
  }

  async #search(gen: number, why: string): Promise<void> {
    this.lines = [];
    this.note = why;
    this.phase = 'searching';
    while (gen === this.#generation) {
      const res = await post('/api/match');
      if (gen !== this.#generation) return;
      const body = (await res.json().catch(() => ({}))) as { status?: string; token?: string; error?: string };
      if (res.status === 403) return this.stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
      if (res.status === 429) {
        await sleep(5000);
        continue;
      }
      if (!res.ok) return this.stopWith(body.error ?? `The server answered ${res.status}.`);
      if (body.status === 'matched' && body.token) return this.#connect(gen, body.token);
      await sleep(1000);
    }
  }

  async #connect(gen: number, token: string): Promise<void> {
    this.phase = 'connecting';
    // purpleume:excerpt start
    let r: Room;
    try {
      r = await Room.connect(token, { getToken, messages: true });
    } catch (err) {
      if (gen !== this.#generation) return;
      if (spendingLimit(err)) return this.stopWith(SPENDING_LIMIT_NOTE);
      return this.next(`Could not connect: ${message(err)}`);
    }
    if (gen !== this.#generation) return void (await r.disconnect());
    this.#room = r;

    for (const event of REFRESH_ON) r.on(event, () => this.#refresh());
    r.on('participantJoined', () => (this.phase = 'talking'));
    r.on('participantLeft', ({ reason }) => {
      if (gen === this.#generation) void this.next(leftNote(reason));
    });
    r.on('message', ({ payload, from }) => {
      if (from) this.lines.push({ id: ++this.#lineId, from: 'them', text: payload });
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      // The room was closed because the account reached its spending limit.
      if (spendingLimit(error)) return void this.stopWith(SPENDING_LIMIT_NOTE);
      // Removed by the server: reported, or flagged by moderation.
      if (reason === 'kicked') return void this.stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
      void this.next(`The call ended: ${reason}.`);
    });
    // purpleume:excerpt end

    this.phase = r.remoteParticipants.size > 0 ? 'talking' : 'connecting';
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === this.#generation) return this.stopWith(`Camera or microphone: ${message(err)}`);
      return;
    }
    this.#refresh();
    // The other person may have closed the page just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === this.#generation && r.remoteParticipants.size === 0) void this.next('The other person did not connect.');
  }

  start(): void {
    void this.#search(++this.#generation, '');
  }

  async next(why: string): Promise<void> {
    const gen = ++this.#generation;
    await this.#hangUp();
    if (gen === this.#generation) void this.#search(gen, why);
  }

  async stopWith(why: string): Promise<void> {
    ++this.#generation;
    await this.#hangUp();
    this.note = why;
    this.phase = 'stopped';
  }

  async report(): Promise<void> {
    const res = await post('/api/report');
    await this.next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
  }

  async send(text: string): Promise<void> {
    const r = this.#room;
    if (!r || !text.trim()) return;
    try {
      await r.sendMessage(text, { topic: 'chat' });
      this.lines.push({ id: ++this.#lineId, from: 'you', text });
    } catch (err) {
      this.note = `The message was not sent: ${message(err)}`;
    }
  }

  async resumePlayback(): Promise<void> {
    await this.#room?.resumePlayback();
    this.#refresh();
  }

  /** The page goes away: leave the call without waiting. */
  close(): void {
    ++this.#generation;
    void this.#room?.disconnect();
    this.#room = null;
  }
}
