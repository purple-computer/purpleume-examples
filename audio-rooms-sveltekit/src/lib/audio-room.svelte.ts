// The audio room in the browser, with @purpleume/rtc: joining with the role
// the server gives, raised hands, the invitation to speak, and who is talking.
// Only AudioRoom.svelte creates one, in onMount, so the SDK never runs during
// server rendering.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, RoomMessageEvent, SendMessageOptions, Track } from '@purpleume/rtc';

export type Role = 'host' | 'speaker' | 'listener';
type Person = LocalParticipant | RemoteParticipant;

/** What the page shows about one person: plain data, read again on every room event. */
export interface PersonView {
  identity: string;
  name: string;
  isLocal: boolean;
  role: Role;
  /** Their microphone, to play (never your own). */
  audio: Track | undefined;
  muted: boolean;
}

// The room object changes in place. These are the events after which the
// page has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

/** The role in a participant's token metadata (see src/lib/server/tokens.ts). */
export function roleOf(p: Person): Role {
  try {
    const role = JSON.parse(p.metadata ?? '{}').role;
    return role === 'host' || role === 'speaker' ? role : 'listener';
  } catch {
    return 'listener';
  }
}

class TokenRefused extends Error {}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

export class AudioRoomClient {
  role = $state<Role>('listener');
  phase = $state<'connecting' | 'live' | 'ended'>('connecting');
  note = $state('');
  /** Listeners with a raised hand, in the order they raised it (the host's page). */
  hands = $state<string[]>([]);
  handRaised = $state(false);
  /** Speakers the host muted, as the host's page remembers them. */
  mutedByHost = $state<string[]>([]);
  speaking = $state<string[]>([]);

  // The Room stays a plain field, never wrapped in a $state proxy. `#version`
  // tells `view` when it changed inside. A room that was replaced (rejoining
  // with another role) or left says nothing any more.
  #room: Room | null = null;
  #version = $state(0);
  #stopped = false;
  readonly #roomId: string;
  readonly #hostIdentity: string;
  // Who is talking: the level of each microphone, measured in the page.
  readonly #meters = createMeters((ids) => (this.speaking = ids));

  constructor(roomId: string, hostIdentity: string) {
    this.#roomId = roomId;
    this.#hostIdentity = hostIdentity;
  }

  #refresh = () => void this.#version++;

  async #fetchToken(): Promise<{ token: string; role: Role }> {
    const res = await fetch(`/rooms/${this.#roomId}/token`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new TokenRefused(body.error ?? body.message ?? `The server answered ${res.status}.`);
    return body;
  }

  async join(): Promise<void> {
    this.phase = 'connecting';
    let r: Room;
    try {
      const first = await this.#fetchToken();
      this.role = first.role;
      // With getToken, the SDK fetches a new token when it has to reconnect.
      r = await Room.connect(first.token, { getToken: async () => (await this.#fetchToken()).token, messages: true });
    } catch (err) {
      return this.#end(err instanceof TokenRefused ? `${err.message}.` : `Could not connect: ${message(err)}`);
    }
    if (this.#stopped) return void r.disconnect();
    this.#room = r;
    for (const event of REFRESH_ON) r.on(event, this.#refresh);
    r.on('trackSubscribed', ({ track, participant }) => {
      if (track.source === 'microphone') this.#meters.add(participant.identity, track.mediaStreamTrack);
    });
    r.on('trackUnsubscribed', ({ track, participant }) => {
      if (track.source === 'microphone') this.#meters.remove(participant.identity);
    });
    r.on('participantLeft', ({ participant }) => {
      this.hands = this.hands.filter((id) => id !== participant.identity);
      this.#meters.remove(participant.identity);
    });
    r.on('message', (event) => this.#onMessage(r, event));
    r.on('disconnected', ({ reason }) => {
      if (r !== this.#room) return;
      this.#room = null;
      this.#refresh();
      this.#meters.clear();
      // Removed through the REST API: moved back to the audience, or removed
      // for good. The token endpoint knows which.
      if (reason === 'kicked') return void this.#rejoin('The host moved you to the audience.');
      if (reason === 'room_closed') return this.#end('The host ended the room.');
      this.#end(`Disconnected (${reason}).`);
    });

    this.phase = 'live';
    if (this.role !== 'listener') {
      try {
        const mic = await r.localParticipant.publishMicrophone();
        this.#meters.add(r.localParticipant.identity, mic.track.mediaStreamTrack);
      } catch (err) {
        this.note = `Microphone: ${message(err)}`;
      }
    }
    this.#refresh();
  }

  #onMessage(r: Room, { topic, payload, from }: RoomMessageEvent): void {
    // From the server (no `from`): the host invited this listener to speak.
    if (topic === 'invite' && !from && this.role === 'listener') {
      void this.#rejoin('The host invited you to speak.');
      return;
    }
    // From a listener to the host: a hand raised or lowered.
    if (topic === 'hand' && from && this.role === 'host') {
      const rest = this.hands.filter((id) => id !== from.identity);
      this.hands = payload === 'up' && r.remoteParticipants.has(from.identity) ? [...rest, from.identity] : rest;
    }
  }

  /** Leaves and joins again with the role the server has for us now. */
  async #rejoin(why: string): Promise<void> {
    const old = this.#room;
    this.#room = null;
    this.#refresh();
    this.#meters.clear();
    this.hands = [];
    this.handRaised = false;
    this.note = why;
    if (old) await old.disconnect();
    if (!this.#stopped) await this.join();
  }

  #end(why: string): void {
    this.#stopped = true;
    this.phase = 'ended';
    this.note = why;
    this.#meters.clear();
  }

  leave = async (): Promise<void> => {
    const r = this.#room;
    this.#room = null;
    this.#refresh();
    this.#end('You left the room.');
    await r?.disconnect();
  };

  /**
   * Sends a message, once more after a moment when the messages are not
   * connected yet: right after joining they can still be opening.
   */
  async #send(payload: string, options: SendMessageOptions): Promise<void> {
    const r = this.#room;
    if (!r) return;
    try {
      await r.sendMessage(payload, options);
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await r.sendMessage(payload, options);
    }
  }

  raiseHand = async (up: boolean): Promise<void> => {
    try {
      await this.#send(up ? 'up' : 'down', { topic: 'hand', to: this.#hostIdentity });
      this.handRaised = up;
      this.note = up ? 'Your hand is raised. The host can invite you to speak.' : '';
    } catch (err) {
      this.note = err instanceof PurpleumeError && err.code === 'not_found' ? 'The host is not in the room right now.' : `Not sent: ${message(err)}`;
    }
  };

  toggleMute = async (): Promise<void> => {
    const r = this.#room;
    const mic = r?.localParticipant.getPublication('microphone');
    if (!r || !mic) return;
    try {
      await r.localParticipant.setMuted('microphone', !mic.muted);
    } catch (err) {
      this.note = err instanceof PurpleumeError && err.code === 'forbidden' ? 'The host muted your microphone.' : message(err);
    }
    this.#refresh();
  };

  /** After one of the host's form actions succeeded: what the host's page remembers. */
  hostDone(action: string, identity: string): void {
    if (action === 'invite') this.hands = this.hands.filter((id) => id !== identity);
    if (action === 'mute') this.mutedByHost = [...this.mutedByHost, identity];
    if (action === 'unmute') this.mutedByHost = this.mutedByHost.filter((id) => id !== identity);
  }

  /** Some browsers play no sound, and measure no levels, until the user clicks. */
  resumeAudio = (): void => this.#meters.resume();
  playSound = (): void => {
    void this.#room?.resumePlayback();
    this.#meters.resume();
  };

  nameOf = (identity: string): string => (this.#version >= 0 ? (this.#room?.remoteParticipants.get(identity)?.name ?? identity) : identity);

  // What the page shows, read again whenever `#version` changes.
  view = $derived.by(() => {
    void this.#version;
    const r = this.#room;
    if (!r) return { stage: [] as PersonView[], audience: [] as PersonView[], playbackBlocked: false, canSend: false, micMuted: false, reconnecting: false };
    const people = [r.localParticipant, ...r.remoteParticipants.values()].map((p): PersonView => {
      const mic = p.getPublication('microphone');
      return {
        identity: p.identity,
        name: p.name ?? p.identity,
        isLocal: p.isLocal,
        role: p.isLocal ? this.role : roleOf(p),
        audio: !p.isLocal && mic && 'track' in mic ? mic.track : undefined,
        muted: !mic || mic.muted,
      };
    });
    const mic = r.localParticipant.getPublication('microphone');
    return {
      stage: people.filter((p) => p.role !== 'listener').sort((a, b) => Number(b.role === 'host') - Number(a.role === 'host')),
      audience: people.filter((p) => p.role === 'listener'),
      playbackBlocked: r.playbackBlockedElements.length > 0,
      canSend: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
      micMuted: mic?.muted ?? false,
      reconnecting: r.state === 'reconnecting',
    };
  });
}

/** Audio levels of several microphones with Web Audio; calls `onChange` with who is above the threshold. */
function createMeters(onChange: (identities: string[]) => void) {
  let context: AudioContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const meters = new Map<string, { source: MediaStreamAudioSourceNode; analyser: AnalyserNode; quietSince: number }>();
  const samples = new Uint8Array(512);
  let last = '';

  function tick() {
    const now = Date.now();
    const loud: string[] = [];
    for (const [identity, m] of meters) {
      m.analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += ((s - 128) / 128) ** 2;
      if (Math.sqrt(sum / samples.length) > 0.03) m.quietSince = now;
      // Still "speaking" for a moment after the voice drops, so the highlight does not flicker.
      if (now - m.quietSince < 600) loud.push(identity);
    }
    const key = loud.join(',');
    if (key !== last) onChange(loud);
    last = key;
  }

  return {
    add(identity: string, track: MediaStreamTrack) {
      this.remove(identity);
      context ??= new AudioContext();
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      meters.set(identity, { source, analyser, quietSince: 0 });
      timer ??= setInterval(tick, 200);
    },
    remove(identity: string) {
      meters.get(identity)?.source.disconnect();
      meters.delete(identity);
    },
    clear() {
      for (const id of [...meters.keys()]) this.remove(id);
      if (timer) clearInterval(timer);
      timer = undefined;
      last = '';
      onChange([]);
    },
    /** Browsers start an AudioContext suspended until the user clicks. */
    resume() {
      void context?.resume();
    },
  };
}
