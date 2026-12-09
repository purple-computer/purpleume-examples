// The audio room in the browser, with @purpleume/rtc: joining with the role
// the server gives, raised hands, the invitation to speak, and the host's
// controls. Used by AudioRoom.client.vue only, so it never runs during server
// rendering.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, RoomMessageEvent, SendMessageOptions } from '@purpleume/rtc';

export type Role = 'host' | 'speaker' | 'listener';
export type Person = LocalParticipant | RemoteParticipant;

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

/** The role in a participant's token metadata (see server/lib/tokens.ts). */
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

export function useAudioRoom(roomId: string, hostIdentity: string) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the template when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const role = ref<Role>('listener');
  const phase = ref<'connecting' | 'live' | 'ended'>('connecting');
  const note = ref('');
  /** Listeners with a raised hand, in the order they raised it (the host's page). */
  const hands = ref<string[]>([]);
  const handRaised = ref(false);
  /** Speakers the host muted, as the host's page remembers them. */
  const mutedByHost = ref<string[]>([]);
  const speaking = ref<string[]>([]);

  // The room whose events count. A room that was replaced (rejoining with
  // another role) or left says nothing any more.
  let current: Room | null = null;
  let stopped = false;
  const refresh = () => version.value++;

  async function fetchToken(): Promise<{ token: string; role: Role }> {
    const res = await fetch(`/api/rooms/${roomId}/token`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new TokenRefused(body.error ?? `The server answered ${res.status}.`);
    return body;
  }

  async function join(): Promise<void> {
    phase.value = 'connecting';
    let r: Room;
    try {
      const first = await fetchToken();
      role.value = first.role;
      // With getToken, the SDK fetches a new token when it has to reconnect.
      r = await Room.connect(first.token, { getToken: async () => (await fetchToken()).token, messages: true });
    } catch (err) {
      return end(err instanceof TokenRefused ? `${err.message}.` : `Could not connect: ${message(err)}`);
    }
    if (stopped) return void r.disconnect();
    current = r;
    room.value = markRaw(r);
    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('trackSubscribed', ({ track, participant }) => {
      if (track.source === 'microphone') meters.add(participant.identity, track.mediaStreamTrack);
    });
    r.on('trackUnsubscribed', ({ track, participant }) => {
      if (track.source === 'microphone') meters.remove(participant.identity);
    });
    r.on('participantLeft', ({ participant }) => {
      hands.value = hands.value.filter((id) => id !== participant.identity);
      meters.remove(participant.identity);
    });
    r.on('message', (event) => onMessage(r, event));
    r.on('disconnected', ({ reason }) => {
      if (r !== current) return;
      current = null;
      room.value = null;
      meters.clear();
      // Removed through the REST API: moved back to the audience, or removed
      // for good. The token route knows which.
      if (reason === 'kicked') return void rejoin('The host moved you to the audience.');
      if (reason === 'room_closed') return end('The host ended the room.');
      end(`Disconnected (${reason}).`);
    });

    phase.value = 'live';
    if (role.value !== 'listener') {
      try {
        const mic = await r.localParticipant.publishMicrophone();
        meters.add(r.localParticipant.identity, mic.track.mediaStreamTrack);
      } catch (err) {
        note.value = `Microphone: ${message(err)}`;
      }
    }
    refresh();
  }

  function onMessage(r: Room, { topic, payload, from }: RoomMessageEvent): void {
    // From the server (no `from`): the host invited this listener to speak.
    if (topic === 'invite' && !from && role.value === 'listener') {
      void rejoin('The host invited you to speak.');
      return;
    }
    // From a listener to the host: a hand raised or lowered.
    if (topic === 'hand' && from && role.value === 'host') {
      const rest = hands.value.filter((id) => id !== from.identity);
      hands.value = payload === 'up' && r.remoteParticipants.has(from.identity) ? [...rest, from.identity] : rest;
    }
  }

  /** Leaves and joins again with the role the server has for us now. */
  async function rejoin(why: string): Promise<void> {
    const old = current;
    current = null;
    room.value = null;
    meters.clear();
    hands.value = [];
    handRaised.value = false;
    note.value = why;
    if (old) await old.disconnect();
    if (!stopped) await join();
  }

  function end(why: string): void {
    stopped = true;
    phase.value = 'ended';
    note.value = why;
    meters.clear();
  }

  async function leave(): Promise<void> {
    const r = current;
    current = null;
    end('You left the room.');
    room.value = null;
    await r?.disconnect();
  }

  /**
   * Sends a message, once more after a moment when the messages are not
   * connected yet: right after joining they can still be opening.
   */
  async function send(payload: string, options: SendMessageOptions): Promise<void> {
    const r = room.value;
    if (!r) return;
    try {
      await r.sendMessage(payload, options);
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await r.sendMessage(payload, options);
    }
  }

  async function raiseHand(up: boolean): Promise<void> {
    try {
      await send(up ? 'up' : 'down', { topic: 'hand', to: hostIdentity });
      handRaised.value = up;
      note.value = up ? 'Your hand is raised. The host can invite you to speak.' : '';
    } catch (err) {
      note.value = err instanceof PurpleumeError && err.code === 'not_found' ? 'The host is not in the room right now.' : `Not sent: ${message(err)}`;
    }
  }

  async function toggleMute(): Promise<void> {
    const r = room.value;
    const mic = r?.localParticipant.getPublication('microphone');
    if (!r || !mic) return;
    try {
      await r.localParticipant.setMuted('microphone', !mic.muted);
    } catch (err) {
      note.value = err instanceof PurpleumeError && err.code === 'forbidden' ? 'The host muted your microphone.' : message(err);
    }
    refresh();
  }

  /** The host's controls, through the server routes (which check that we are the host). */
  async function host(action: 'invite' | 'mute' | 'unmute' | 'audience' | 'remove', identity: string): Promise<void> {
    const path = action === 'unmute' ? 'mute' : action;
    const res = await fetch(`/api/rooms/${roomId}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identity, muted: action === 'mute' }),
    });
    if (!res.ok) {
      note.value = (await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`;
      return;
    }
    if (action === 'invite') hands.value = hands.value.filter((id) => id !== identity);
    if (action === 'mute') mutedByHost.value = [...mutedByHost.value, identity];
    if (action === 'unmute') mutedByHost.value = mutedByHost.value.filter((id) => id !== identity);
  }

  async function endRoom(): Promise<void> {
    const res = await fetch(`/api/rooms/${roomId}/end`, { method: 'POST' });
    if (!res.ok) note.value = `The room was not ended (${res.status}).`;
    // purpleUMe disconnects everyone, us included: `disconnected` with room_closed.
  }

  // Who is talking: the level of each microphone, measured in the page. The
  // Web SDK hands out the browser's MediaStreamTrack for this.
  const meters = createMeters((ids) => (speaking.value = ids));

  // What the template shows, read again whenever `version` changes.
  const view = computed(() => {
    void version.value;
    const r = room.value;
    if (!r) return { stage: [] as Person[], audience: [] as Person[], playbackBlocked: false, canSend: false, micMuted: false, reconnecting: false };
    const people: Person[] = [r.localParticipant, ...r.remoteParticipants.values()];
    const roleIn = (p: Person) => (p.isLocal ? role.value : roleOf(p));
    const mic = r.localParticipant.getPublication('microphone');
    return {
      stage: people.filter((p) => roleIn(p) !== 'listener').sort((a, b) => Number(roleIn(b) === 'host') - Number(roleIn(a) === 'host')),
      audience: people.filter((p) => roleIn(p) === 'listener'),
      playbackBlocked: r.playbackBlockedElements.length > 0,
      canSend: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
      micMuted: mic?.muted ?? false,
      reconnecting: r.state === 'reconnecting',
    };
  });

  onMounted(() => void join());
  onBeforeUnmount(() => void leave());

  return { room, version, role, phase, note, hands, handRaised, mutedByHost, speaking, view, raiseHand, toggleMute, host, endRoom, leave, resumeAudio: () => meters.resume() };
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
