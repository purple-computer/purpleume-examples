// A student's side as runes: watching the class, raising a hand, and joining
// again with a new token when the teacher allows or stops them speaking. Only
// StudentView creates one, and it joins in onMount, in the browser alone.
import type { Room } from '@purpleume/rtc';

import { ConnectQueue, message, moderationPaused, MUTED_BY_TEACHER, post, REFRESH_ON, send, speakNote, spendingLimit, toggleMicrophone, type Line } from './classroom.ts';

type Phase = 'connecting' | 'in-class' | 'stopped';

export const TEACHER = 'teacher';
const SPENDING_LIMIT_NOTE = 'The class is not available right now: this site reached its monthly spending limit. Try again later.';

export class StudentClass {
  phase = $state<Phase>('connecting');
  note = $state('');
  lines = $state<Line[]>([]);
  hand = $state(false);

  // The Room stays a plain field: never wrapped in a $state proxy. `#version`
  // tells `view` when the room changed inside.
  #room: Room | null = null;
  #version = $state(0);
  #lineId = 0;
  // Every join and leave gets a new number. Work started for an older number
  // stops as soon as it notices.
  #generation = 0;
  #queue = new ConnectQueue();
  readonly #onLeft: (why: 'ended' | 'left') => void;

  constructor(onLeft: (why: 'ended' | 'left') => void) {
    this.#onLeft = onLeft;
  }

  refresh = () => void this.#version++;
  /** Changes whenever the room has something new to show; the tiles read it. */
  get version(): number {
    return this.#version;
  }
  #setRoom(r: Room | null): void {
    this.#room = r;
    this.refresh();
  }

  async #hangUp(): Promise<void> {
    const r = this.#room;
    this.#setRoom(null);
    if (r) await r.disconnect();
  }

  /**
   * Joins the class with a new token. The token says whether this student may
   * publish: to start or stop speaking, the page joins again.
   */
  join = async (why = ''): Promise<void> => {
    const gen = ++this.#generation;
    await this.#hangUp();
    this.phase = 'connecting';
    this.note = why;

    let r: Room | null;
    try {
      r = await this.#queue.connect({ messages: true }, () => gen === this.#generation);
    } catch (err) {
      if (gen !== this.#generation) return;
      this.phase = 'stopped';
      if (spendingLimit(err)) return void (this.note = SPENDING_LIMIT_NOTE);
      const text = message(err);
      if (text.includes('has ended')) return this.#onLeft('ended');
      this.note = `Could not connect: ${text}`;
      return;
    }
    // Left again already: a newer join or the view's cleanup came first.
    if (!r) return;
    this.#setRoom(r);
    this.hand = false;

    for (const event of REFRESH_ON) r.on(event, this.refresh);
    r.on('message', ({ payload, topic, from, participant }) => {
      if (topic === 'speak') {
        // Only the server may say this; it sends without `from`. The token is
        // what really decides: a page that rejoins without permission gets a
        // token without the publish grant.
        if (!from) void this.join(speakNote(payload));
        return;
      }
      if (topic === 'chat' && from) {
        const who = from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student');
        this.lines.push({ id: ++this.#lineId, who, text: payload, mine: false });
      }
    });
    let messagesWereOpen = r.messagesState === 'open';
    r.on('messagesState', ({ state }) => {
      // Messages that arrive while they reconnect are lost. Ask the server
      // whether the teacher changed anything meanwhile.
      if (state === 'open' && messagesWereOpen) void this.#checkPermission(gen);
      if (state === 'open') messagesWereOpen = true;
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      this.#setRoom(null);
      if (reason === 'room_closed') return this.#onLeft('ended');
      this.phase = 'stopped';
      if (spendingLimit(error)) this.note = SPENDING_LIMIT_NOTE;
      else if (reason === 'kicked') this.note = 'You were removed from the class.';
      else if (reason === 'replaced') this.note = 'You opened the class in another window.';
      else this.note = `Disconnected: ${reason}.`;
    });

    this.phase = 'in-class';
    if (r.localParticipant.permissions.canPublish) {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === this.#generation) this.note = `Camera or microphone: ${message(err)}`;
      }
    }
    this.refresh();
  };

  async #checkPermission(gen: number): Promise<void> {
    const res = await fetch('/api/me').catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { role: string | null; allowed?: boolean } | null;
    if (gen !== this.#generation || answer?.role !== 'student') return;
    const canPublish = this.#room?.localParticipant.permissions.canPublish ?? false;
    if (answer.allowed !== canPublish) void this.join(speakNote(JSON.stringify({ allowed: answer.allowed })));
  }

  raiseHand = async (raised: boolean): Promise<void> => {
    const r = this.#room;
    if (!r) return;
    try {
      await send(r, JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
      this.hand = raised;
    } catch (err) {
      this.note = `The teacher did not get it: ${message(err)}`;
    }
  };

  toggleMic = async (): Promise<void> => {
    const r = this.#room;
    const why = r ? await toggleMicrophone(r) : '';
    if (why) this.note = why;
    this.refresh();
  };

  leave = async (): Promise<void> => {
    ++this.#generation;
    await this.#hangUp();
    await post('/api/leave');
    this.#onLeft('left');
  };

  sendChat = async (text: string): Promise<void> => {
    const r = this.#room;
    if (!r || !text.trim()) return;
    try {
      await send(r, text, { topic: 'chat' });
      this.lines.push({ id: ++this.#lineId, who: 'You', text, mine: true });
    } catch (err) {
      this.note = `The message was not sent: ${message(err)}`;
    }
  };

  /** Leaves the room without leaving the class: the page was left. */
  close = (): void => {
    ++this.#generation;
    void this.#hangUp();
  };

  /** What the page shows, read again whenever the room changes. */
  view = $derived.by(() => {
    void this.#version;
    const r = this.#room;
    const teacher = r?.remoteParticipants.get(TEACHER);
    const me = r?.localParticipant;
    return {
      connected: r !== null,
      teacher,
      me,
      screen: Boolean(teacher?.getPublication('screen')),
      canSpeak: me?.permissions.canPublish ?? false,
      micMuted: me?.getPublication('microphone')?.muted ?? false,
      // The teacher pressed Stop speaking: the server muted the microphone,
      // and the page is about to join again without the right to publish.
      mutedByTeacher: me?.getPublication('microphone')?.mutedByServer ?? false,
      others: r ? [...r.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.publications.size > 0) : [],
      reconnecting: r?.state === 'reconnecting',
      paused: moderationPaused(r),
      playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
      canSend: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
    };
  });

  /** Clears the "muted by the teacher" note once the mute is gone. */
  clearMutedNote = (): void => {
    if (!this.view.mutedByTeacher && this.note === MUTED_BY_TEACHER) this.note = '';
  };

  resumePlayback = () => void this.#room?.resumePlayback().then(this.refresh);
}
