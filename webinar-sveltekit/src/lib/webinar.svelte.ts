// The webinar as runes, with @purpleume/rtc: the presenters' cameras and
// slides, the question box, the presenters' queue and the questions on stage.
// Only the browser creates one (in onMount), so the SDK never runs during
// server rendering.
import { PurpleumeError, Room, type Participant, type RoomEventName, type RoomMessageEvent, type Track } from '@purpleume/rtc';

import { isPresenter, MAX_QUESTION, type Question, type Role, type StageQuestion } from './roles.ts';

/** What a tile shows for one presenter. */
export interface Tile {
  identity: string;
  label: string;
  video: Track | undefined;
  audio: Track | undefined;
}

export type Incoming = { key: string; text: string; asker: string };

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  return {
    identity: p.identity,
    label: p.isLocal ? `${p.name} (you)` : (p.name ?? p.identity),
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : p.getPublication('microphone')?.track,
  };
}

function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

/** POSTs or GETs one of the JSON routes; throws its `error`. */
async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${path}: HTTP ${res.status}`);
  return data;
}

// The room changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

export class Webinar {
  status = $state('Connecting...');
  note = $state('');
  joined = $state(false);
  ended = $state(false);
  reconnecting = $state(false);
  soundBlocked = $state(false);
  canSend = $state(false);
  sharing = $state(false);
  count = $state(0);
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  presenters = $state.raw<Tile[]>([]);
  slides = $state.raw<Track | undefined>();
  incoming = $state.raw<Incoming[]>([]);
  onStage = $state.raw<StageQuestion[]>([]);
  ranked = $derived([...this.onStage].sort((a, b) => b.votes - a.votes));

  readonly role: Role;
  #room: Room | undefined;
  #left = false;

  constructor(role: Role) {
    this.role = role;
  }

  // The SDK calls this again by itself when it has to reconnect.
  #getToken = async (): Promise<string> => (await call<{ token: string }>('POST', '/api/token')).token;

  #refresh(): void {
    const r = this.#room;
    if (!r) return;
    const presenters = [r.localParticipant, ...r.remoteParticipants.values()].filter((p) => isPresenter(p.identity));
    this.presenters = presenters.map(tileOf);
    this.slides = presenters.map((p) => p.getPublication('screen')?.track).find((t) => t);
    this.sharing = !!r.localParticipant.getPublication('screen');
    this.count = r.remoteParticipants.size + 1;
    this.reconnecting = r.state === 'reconnecting';
    this.ended = r.state === 'disconnected';
    this.soundBlocked = r.playbackBlockedElements.length > 0;
    this.canSend = r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages;
  }

  #onMessage({ topic, payload, from, participant }: RoomMessageEvent): void {
    // Questions come from attendees, to presenters only (see `to` in ask()).
    if (topic === 'question' && from && this.role === 'presenter') {
      const q = parse<Question>(payload);
      if (!q || typeof q.text !== 'string' || typeof q.id !== 'string') return;
      const key = `${from.identity}:${q.id}`;
      if (!this.incoming.some((x) => x.key === key)) this.incoming = [...this.incoming, { key, text: q.text.slice(0, MAX_QUESTION), asker: participant?.name ?? from.identity }];
    }
    // Stage and votes are sent by the server only: no `from`.
    if (topic === 'stage' && !from) {
      const q = parse<StageQuestion>(payload);
      if (!q) return;
      if (!this.onStage.some((x) => x.key === q.key)) this.onStage = [q, ...this.onStage];
      this.incoming = this.incoming.filter((x) => x.key !== q.key);
    }
    if (topic === 'votes' && !from) {
      const v = parse<{ key: string; votes: number }>(payload);
      if (v) this.onStage = this.onStage.map((q) => (q.key === v.key ? { ...q, votes: Math.max(q.votes, v.votes) } : q));
    }
  }

  async start(): Promise<void> {
    let r: Room;
    try {
      r = await Room.connect(await this.#getToken(), { getToken: this.#getToken, messages: true });
    } catch (err) {
      this.status = `Could not join: ${message(err)}`;
      return;
    }
    if (this.#left) return void (await r.disconnect()); // the page was left while connecting
    this.#room = r;
    this.joined = true;
    for (const e of REFRESH_ON) r.on(e, () => this.#refresh());
    r.on('disconnected', ({ reason }) => {
      this.status = `The webinar ended for you: ${reason}.`;
      this.#refresh();
    });
    r.on('message', (ev) => this.#onMessage(ev));
    this.status = this.role === 'presenter' ? 'Live: you are presenting.' : 'Watching.';
    this.#refresh();
    // Questions approved before this page joined.
    const before = await call<{ questions: StageQuestion[] }>('GET', '/api/stage').catch(() => null);
    if (before) this.onStage = [...this.onStage, ...before.questions.filter((q) => !this.onStage.some((x) => x.key === q.key))];
    if (this.role === 'presenter') {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        this.note = `Camera or microphone: ${message(err)}`;
      }
    }
    this.#refresh();
  }

  stop(): void {
    this.#left = true;
    void this.#room?.disconnect();
  }

  async toggleSlides(): Promise<void> {
    const r = this.#room;
    if (!r) return;
    try {
      if (this.sharing) await r.localParticipant.unpublish('screen');
      // From a click: browsers ask which tab or window to share.
      else await r.localParticipant.publishScreen();
    } catch (err) {
      this.note = `Share slides: ${message(err)}`;
    }
    this.#refresh();
  }

  /** Sends a question to the presenters only: other attendees do not see unapproved questions. */
  async ask(text: string): Promise<boolean> {
    const r = this.#room;
    const line = text.trim();
    if (!r || !line) return false;
    const to = [...r.remoteParticipants.values()]
      .filter((p) => isPresenter(p.identity))
      .map((p) => p.identity)
      .slice(0, 16);
    if (to.length === 0) {
      this.note = 'No presenter is in the room yet.';
      return false;
    }
    try {
      const q: Question = { id: crypto.randomUUID().slice(0, 8), text: line.slice(0, MAX_QUESTION) };
      await r.sendMessage(JSON.stringify(q), { topic: 'question', to });
      this.note = 'Your question was sent to the presenters.';
      return true;
    } catch (err) {
      this.note = `The question was not sent: ${message(err)}`;
      return false;
    }
  }

  // A presenter approves: the server keeps the question and sends it to
  // everyone through the REST API (topic "stage").
  async approve(q: Incoming): Promise<void> {
    await call('POST', '/api/stage', q).catch((err: Error) => (this.note = err.message || 'Not approved.'));
  }

  async upvote(key: string): Promise<void> {
    await call('POST', '/api/vote', { key }).catch((err: Error) => (this.note = err.message || 'The vote did not count.'));
  }

  dismiss(key: string): void {
    this.incoming = this.incoming.filter((x) => x.key !== key);
  }

  resumeSound(): void {
    this.#room?.resumePlayback().then(() => this.#refresh(), () => {});
  }

  leave(): void {
    void this.#room?.disconnect();
  }
}

/** The attendance report, for presenters. */
export async function loadAttendance(): Promise<{ identity: string; name?: string; seconds: number; present: boolean }[]> {
  return (await call<{ attendees: { identity: string; name?: string; seconds: number; present: boolean }[] }>('GET', '/api/attendance').catch(() => ({ attendees: [] }))).attendees;
}
