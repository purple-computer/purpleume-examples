// The teacher's side as runes: camera, microphone and screen share, the list
// of students with Allow to speak, and the chat. Only TeacherView creates one,
// and it joins in onMount, which runs in the browser alone.
import type { RemoteParticipant, Room } from '@purpleume/rtc';
import { SvelteSet } from 'svelte/reactivity';

import { ConnectQueue, message, moderationPaused, post, REFRESH_ON, send, spendingLimit, toggleMicrophone, type Line } from './classroom.ts';

type Phase = 'connecting' | 'live' | 'stopped';

const SPENDING_LIMIT_NOTE =
  'The class was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.';

export class TeacherClass {
  phase = $state<Phase>('connecting');
  note = $state('');
  lines = $state<Line[]>([]);
  /** Students with a raised hand. */
  hands = new SvelteSet<string>();
  /** Students the teacher has just allowed, until their page has joined again and published. */
  pending = new SvelteSet<string>();

  // The Room stays a plain field: never wrapped in a $state proxy. `#version`
  // tells `view` when the room changed inside.
  #room: Room | null = null;
  #version = $state(0);
  #lineId = 0;
  // Every join and the end of the class get a new number. A join that
  // finishes after a newer one started leaves again at once.
  #generation = 0;
  #queue = new ConnectQueue();
  readonly #onEnded: (why: 'you-ended') => void;

  constructor(onEnded: (why: 'you-ended') => void) {
    this.#onEnded = onEnded;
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

  join = async (): Promise<void> => {
    const gen = ++this.#generation;
    this.phase = 'connecting';
    this.note = '';
    let r: Room | null;
    try {
      r = await this.#queue.connect({ messages: true }, () => gen === this.#generation);
    } catch (err) {
      if (gen !== this.#generation) return;
      this.phase = 'stopped';
      this.note = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
      return;
    }
    // Left again already: a newer join or the view's cleanup came first.
    if (!r) return;
    this.#setRoom(r);
    for (const event of REFRESH_ON) r.on(event, this.refresh);
    r.on('participantLeft', ({ participant }) => {
      this.hands.delete(participant.identity);
      this.pending.delete(participant.identity);
    });
    r.on('trackPublished', ({ participant }) => this.pending.delete(participant.identity));
    r.on('message', ({ payload, topic, from, participant }) => {
      if (!from) return;
      if (topic === 'chat') this.lines.push({ id: ++this.#lineId, who: participant?.name ?? 'A student', text: payload, mine: false });
      if (topic === 'hand') {
        let raised = false;
        try {
          raised = JSON.parse(payload).raised === true;
        } catch {
          // Not ours: ignore it.
        }
        if (raised) this.hands.add(from.identity);
        else this.hands.delete(from.identity);
      }
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      this.#setRoom(null);
      this.phase = 'stopped';
      if (spendingLimit(error)) this.note = SPENDING_LIMIT_NOTE;
      else this.note = reason === 'replaced' ? 'You opened the class in another window.' : `Disconnected: ${reason}.`;
    });
    this.phase = 'live';
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === this.#generation) this.note = `Camera or microphone: ${message(err)}`;
    }
    this.refresh();
  };

  shareScreen = async (): Promise<void> => {
    const r = this.#room;
    if (!r) return;
    try {
      // From the click handler: browsers open the picker only for a user action.
      await r.localParticipant.publishScreen({ contentHint: 'detail' });
    } catch (err) {
      this.note = `Screen share: ${message(err)}`;
    }
    this.refresh();
  };

  stopSharing = async (): Promise<void> => {
    await this.#room?.localParticipant.unpublish('screen');
    this.refresh();
  };

  toggleMic = async (): Promise<void> => {
    const r = this.#room;
    const why = r ? await toggleMicrophone(r) : '';
    if (why) this.note = why;
    this.refresh();
  };

  setSpeaking = async (student: RemoteParticipant, allowed: boolean): Promise<void> => {
    const res = await post('/api/speak', { identity: student.identity, allowed });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.note = body.error ?? `The server answered ${res.status}.`;
      return;
    }
    this.hands.delete(student.identity);
    if (allowed) this.pending.add(student.identity);
    else this.pending.delete(student.identity);
    this.note = body.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`;
  };

  endClass = async (): Promise<void> => {
    ++this.#generation;
    const r = this.#room;
    this.#setRoom(null);
    await post('/api/end');
    if (r) await r.disconnect();
    this.#onEnded('you-ended');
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

  /** Leaves without ending the class: the page was left. */
  close = (): void => {
    ++this.#generation;
    const r = this.#room;
    this.#setRoom(null);
    void r?.disconnect();
  };

  /** What the page shows, read again whenever the room changes. */
  view = $derived.by(() => {
    void this.#version;
    const r = this.#room;
    const me = r?.localParticipant;
    const remote = r ? [...r.remoteParticipants.values()] : [];
    return {
      connected: r !== null,
      me,
      // Plain rows, new on every change: the SDK's participant objects change
      // in place, so the list would not notice who started publishing.
      students: remote.map((participant) => ({ participant, identity: participant.identity, name: participant.name ?? 'A student', publishing: participant.publications.size > 0 })),
      speakers: remote.filter((s) => s.publications.size > 0),
      sharing: Boolean(me?.getPublication('screen')),
      micMuted: me?.getPublication('microphone')?.muted ?? false,
      reconnecting: r?.state === 'reconnecting',
      paused: moderationPaused(r),
      playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
      canSend: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
    };
  });

  /** Some browsers do not play sound until the user clicks something. */
  resumePlayback = () => void this.#room?.resumePlayback().then(this.refresh);
}
