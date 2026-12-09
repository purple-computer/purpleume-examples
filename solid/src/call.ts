// createCall: the room as signals and a store. Room events write into the
// store by path (people[identity].camera, people[identity].quality, ...), so a
// change reaches only the tile and the text that read that one value.
// Components read the store and call the functions; none of them imports the SDK.
import { PurpleumeError, Room, type ConnectionQuality, type Participant, type Track } from '@purpleume/rtc';
import { createSignal } from 'solid-js';
import { createStore, produce, type SetStoreFunction } from 'solid-js/store';

/** What a tile needs to know about one participant. */
export interface Person {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  screen: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
  cameraMuted: boolean;
  quality: ConnectionQuality;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

/** A message for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** One participant as the store holds it, read from the SDK's objects as they are now. */
export function personOf(p: Participant, label = p.name ?? p.identity): Person {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    screen: p.getPublication('screen')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
    cameraMuted: p.getPublication('camera')?.muted ?? false,
    quality: p.connectionQuality,
  };
}

/**
 * Keeps `people` in step with the room. Exported for the tests, which hand it
 * a stand-in for the Room.
 */
export function bindRoom(room: Room, setPeople: SetStoreFunction<Record<string, Person>>, localLabel: string): void {
  // setPeople(identity, person) merges into the existing entry: values that
  // did not change keep their subscribers quiet.
  const put = (p: Participant) => {
    // A late event for someone who has left must not bring their tile back.
    if (!p.isLocal && !room.remoteParticipants.has(p.identity)) return;
    setPeople(p.identity, personOf(p, p.isLocal ? localLabel : undefined));
  };
  setPeople(produce((all) => {
    for (const id of Object.keys(all)) delete all[id];
  }));
  put(room.localParticipant);
  for (const p of room.remoteParticipants.values()) put(p);

  room.on('participantJoined', ({ participant }) => put(participant));
  room.on('participantLeft', ({ participant }) => setPeople(produce((all) => void delete all[participant.identity])));
  for (const event of ['trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted'] as const) {
    room.on(event, ({ participant }) => put(participant));
  }
  room.on('connectionQuality', ({ participant, quality }) => {
    setPeople(produce((all) => {
      const person = all[participant.identity];
      if (person) person.quality = quality;
    }));
  });
}

export function createCall(roomName: string, displayName: string) {
  const [status, setStatus] = createSignal<Status>('idle');
  const [error, setError] = createSignal('');
  const [endReason, setEndReason] = createSignal('');
  const [people, setPeople] = createStore<Record<string, Person>>({});
  const [me, setMe] = createSignal(''); // our identity, set by the server's token
  let room: Room | undefined;
  let seat: string | undefined; // lets the server give this participant a new token on reconnect

  async function getToken(): Promise<string> {
    const res = await fetch('/api/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room: roomName, name: displayName, seat }),
    });
    const body = (await res.json().catch(() => ({}))) as { token?: string; seat?: string; error?: string };
    if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
    seat = body.seat;
    return body.token;
  }

  // The local entry follows our own publications too.
  const refreshMe = () => room && setPeople(room.localParticipant.identity, personOf(room.localParticipant, `${displayName} (you)`));

  async function join(): Promise<void> {
    if (room || status() === 'connecting') return;
    setStatus('connecting');
    setError('');
    // purpleume:excerpt start
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const r = await Room.connect(await getToken(), { getToken });
      if (status() !== 'connecting') {
        await r.disconnect(); // left while connecting
        return;
      }
      room = r;
      setMe(r.localParticipant.identity);
      bindRoom(r, setPeople, `${displayName} (you)`);
      r.on('reconnecting', () => setStatus('reconnecting'));
      r.on('reconnected', () => setStatus('connected'));
      r.on('disconnected', ({ reason, error: err }) => {
        setStatus('ended');
        setEndReason(reason);
        if (err) setError(describe(err));
        room = undefined;
        setPeople(produce((all) => {
          for (const id of Object.keys(all)) delete all[id];
        }));
      });
      setStatus('connected');
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refreshMe();
    } catch (err) {
      setError(describe(err));
      await room?.disconnect();
      room = undefined;
      setStatus('ended');
    }
    // purpleume:excerpt end
  }

  /** Mute or unmute the camera or the microphone; the track stays published. */
  async function toggleMute(source: 'camera' | 'microphone'): Promise<void> {
    const pub = room?.localParticipant.getPublication(source);
    if (!room || !pub) return;
    try {
      await room.localParticipant.setMuted(source, !pub.muted);
    } catch (err) {
      setError(describe(err)); // forbidden: the server muted it
    }
    refreshMe();
  }

  /** Share the screen, or stop sharing. Must run from a click. */
  async function toggleScreen(): Promise<void> {
    if (!room) return;
    try {
      if (room.localParticipant.getPublication('screen')) await room.localParticipant.unpublish('screen');
      else await room.localParticipant.publishScreen();
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'device_permission_denied')) setError(describe(err)); // cancelled picker
    }
    refreshMe();
  }

  /** Our own entry in the store, for the toolbar. */
  const self = () => people[me()];

  async function leave(): Promise<void> {
    setStatus('ended');
    await room?.disconnect();
  }

  return { status, error, endReason, people, self, join, toggleMute, toggleScreen, leave };
}

export type Call = ReturnType<typeof createCall>;
