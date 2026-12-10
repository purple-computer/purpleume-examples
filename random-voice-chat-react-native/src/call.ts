// The call as a Zustand store: searching, connecting, talking, Next, Report,
// mute and reactions. The screen reads it with `useStore`; the work happens in
// the actions here, so the rules are those of the web page
// (../random-voice-chat/app/voice.tsx) and the tests run them in Node with a
// stand-in for the server and the room.
import { createStore } from 'zustand/vanilla';

import type { MatchAnswer } from './api';

export type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';

/** The reactions the app sends and shows. Anything else that arrives is ignored. */
export const REACTIONS = ['👋', '😂', '👍', '❤️', '😮'] as const;
export const REACTION_TOPIC = 'reaction';
/** How long a reaction stays on screen. */
export const REACTION_MS = 3000;
/** How long to wait for the stranger to join the room before moving on. */
export const PEER_TIMEOUT_MS = 15_000;
/** How long the stranger may stay away (their network dropped) before we move on. */
export const RETURN_TIMEOUT_MS = 20_000;

/** The parts of the SDK's Room the store uses. */
export interface CallRoom {
  readonly remoteParticipants: ReadonlyMap<string, unknown>;
  // The payload depends on the event; each listener below says which fields it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (event: any) => void): unknown;
  disconnect(): Promise<void>;
  sendMessage(payload: string, options: { topic: string }): Promise<unknown>;
  readonly localParticipant: {
    publishMicrophone(): Promise<unknown>;
    setMuted(source: 'microphone', muted: boolean): Promise<void>;
  };
}

export interface CallDeps {
  server: { match(): Promise<MatchAnswer>; token(): Promise<string>; leave(): Promise<void>; report(): Promise<boolean> };
  /** Room.connect with messages on, and getToken for reconnects. */
  connect(token: string, getToken: () => Promise<string>): Promise<CallRoom>;
  /** Android asks for the microphone at run time; true elsewhere. */
  allowMicrophone(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type Reaction = { id: number; emoji: string; mine: boolean; at: number };

export interface CallState {
  phase: Phase;
  note: string;
  room: CallRoom | null;
  /** Your nickname and colour in this call, as the stranger sees them. */
  me: { nickname: string; colour: string } | null;
  /** The stranger's network dropped; waiting for them to come back. */
  away: boolean;
  muted: boolean;
  reactions: Reaction[];
  /** Goes up after every room event, so the screen reads the room again. */
  version: number;
  talk(): Promise<void>;
  next(why: string): Promise<void>;
  stop(why?: string): Promise<void>;
  report(): Promise<void>;
  toggleMute(): Promise<void>;
  react(emoji: string): Promise<void>;
}

/** Why the stranger is gone, in words, or null when they may come back. */
export function strangerLeft(reason: string | undefined): string | null {
  if (reason === 'timeout' || reason === 'reconnect') return null;
  if (reason === 'kicked' || reason === 'banned' || reason === 'moderation') return 'The stranger was removed.';
  return 'The stranger left.';
}

function describe(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (e?.code === 'limit_exceeded') return 'Voice chat is not available right now. Try again later.';
  if (typeof e?.code === 'string') return `${e.code}: ${String(e.message)}`;
  return err instanceof Error ? err.message : String(err);
}

export function createCallStore(deps: CallDeps) {
  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  let generation = 0;
  let reactionId = 0;

  return createStore<CallState>()((set, get) => {
    const bump = () => set((s) => ({ version: s.version + 1 }));

    async function hangUp(): Promise<void> {
      const r = get().room;
      set({ room: null, away: false, muted: false, reactions: [] });
      // disconnect() tells the server at once, so the stranger hears us leave.
      if (r) await r.disconnect();
      await deps.server.leave();
    }

    async function stopWith(why: string): Promise<void> {
      ++generation;
      await hangUp();
      set({ phase: 'stopped', note: why });
    }

    async function search(gen: number, why: string): Promise<void> {
      set({ phase: 'searching', note: why });
      while (gen === generation) {
        let answer: MatchAnswer;
        try {
          answer = await deps.server.match();
        } catch (err) {
          if (gen === generation) await stopWith(describe(err));
          return;
        }
        if (gen !== generation) return;
        if (answer.status === 'banned') return stopWith('You cannot be matched right now: you were reported.');
        if (answer.status === 'matched') return connect(gen, answer);
        await deps.sleep(answer.status === 'slow' ? 5000 : 1000);
      }
    }

    async function connect(gen: number, match: Extract<MatchAnswer, { status: 'matched' }>): Promise<void> {
      set({ phase: 'connecting', me: { nickname: match.nickname, colour: match.colour } });
      let r: CallRoom;
      try {
        r = await deps.connect(match.token, () => deps.server.token());
      } catch (err) {
        if (gen === generation) await get().next(`Could not connect: ${describe(err)}`);
        return;
      }
      if (gen !== generation) return void (await r.disconnect());
      set({ room: r });

      for (const event of ['trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected']) {
        r.on(event, bump);
      }
      r.on('participantJoined', () => {
        set({ away: false, phase: 'talking' });
        bump();
      });
      r.on('participantLeft', ({ reason }: { reason?: string }) => {
        if (gen !== generation) return;
        const why = strangerLeft(reason);
        if (why) return void get().next(why);
        // Their network dropped: wait a little for them to come back.
        set({ away: true });
        bump();
        void deps.sleep(RETURN_TIMEOUT_MS).then(() => {
          if (gen === generation && r.remoteParticipants.size === 0) void get().next('The stranger did not come back.');
        });
      });
      r.on('disconnected', ({ reason, error }: { reason: string; error?: { reason?: string } }) => {
        if (gen !== generation) return;
        // Removed by the server: reported.
        if (reason === 'kicked') return void stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
        void get().next(`The call ended: ${reason}.`);
      });
      r.on('message', ({ topic, payload, from }: { topic?: string; payload: string; from?: unknown }) => {
        if (topic !== REACTION_TOPIC || !from || !(REACTIONS as readonly string[]).includes(payload)) return;
        set((s) => ({ reactions: [...s.reactions.slice(-9), { id: ++reactionId, emoji: payload, mine: false, at: deps.now() }] }));
      });

      set({ phase: r.remoteParticipants.size > 0 ? 'talking' : 'connecting' });
      try {
        // The microphone only: the token allows nothing else, and the room is
        // an audio room, so publishCamera() would be refused.
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === generation) await stopWith(`Microphone: ${describe(err)}`);
        return;
      }
      bump();

      // The stranger may have closed the app just after the match.
      await deps.sleep(PEER_TIMEOUT_MS);
      if (gen === generation && r.remoteParticipants.size === 0) void get().next('The stranger did not connect.');
    }

    return {
      phase: 'idle',
      note: '',
      room: null,
      me: null,
      away: false,
      muted: false,
      reactions: [],
      version: 0,

      async talk() {
        const gen = ++generation;
        if (!(await deps.allowMicrophone())) {
          set({ phase: 'stopped', note: 'Allow the microphone for this app in the system settings, then tap Talk again.' });
          return;
        }
        if (gen === generation) await search(gen, '');
      },

      async next(why) {
        const gen = ++generation;
        await hangUp();
        if (gen === generation) void search(gen, why);
      },

      stop: (why = '') => stopWith(why),

      async report() {
        const ok = await deps.server.report().catch(() => false);
        await get().next(ok ? 'Thank you. The stranger you reported was removed.' : 'The report did not go through.');
      },

      async toggleMute() {
        const r = get().room;
        if (!r) return;
        const muted = !get().muted;
        try {
          // The track stays published and sends nothing while muted.
          await r.localParticipant.setMuted('microphone', muted);
          set({ muted });
        } catch (err) {
          set({ note: describe(err) });
        }
      },

      async react(emoji) {
        const r = get().room;
        if (!r || !(REACTIONS as readonly string[]).includes(emoji)) return;
        try {
          await r.sendMessage(emoji, { topic: REACTION_TOPIC });
          set((s) => ({ reactions: [...s.reactions.slice(-9), { id: ++reactionId, emoji, mine: true, at: deps.now() }] }));
        } catch (err) {
          set({ note: `Not sent: ${describe(err)}` });
        }
      },
    };
  });
}
