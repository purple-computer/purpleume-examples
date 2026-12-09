// useBoothRoom: the event's room as refs, around @purpleume/rtc. Used only by
// the .client.vue components, which Nuxt renders in the browser alone, so the
// SDK is never loaded during server rendering.
import { Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

import { describeError } from '~/utils/errors';

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
}

// The SDK's Room changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'trackEnded',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: p.name ?? p.identity,
    isLocal: p.isLocal,
    camera: camera && !camera.muted ? camera.track : undefined,
    microphone: mic && !mic.muted ? mic.track : undefined,
  };
}

/**
 * Joins the room with a token from `tokenPath` when the component mounts,
 * publishes the camera and the microphone once, and leaves on unmount.
 * `onDisconnected` gets a sentence to show, or "" for an expected end.
 */
export function useBoothRoom(tokenPath: string, onDisconnected: (note: string) => void) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the computed values below when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const state = ref<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const note = ref('');
  /** The end of the turn from the server's `turn` message, on the server's clock; 0 until one arrives. */
  const turnEndsAt = ref(0);
  const refresh = () => version.value++;
  let left = false;

  // Called to join and again when a reconnect needs a fresh token.
  async function getToken(): Promise<string> {
    return (await $fetch<{ token: string }>(tokenPath, { method: 'POST' })).token;
  }

  async function join(): Promise<void> {
    try {
      // messages: true opens the message channel, so the server's `turn`
      // message arrives; the token's grants still allow no sending.
      const r = await Room.connect(await getToken(), { getToken, messages: true });
      if (left) return void r.disconnect();
      room.value = r;
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('reconnecting', () => (state.value = 'reconnecting'));
      r.on('reconnected', () => (state.value = 'connected'));
      r.on('limitExceeded', (e) => (note.value = e.message));
      r.on('message', (m) => {
        // Only your server sends without `from`: a participant cannot fake the clock.
        if (m.topic !== 'turn' || m.from) return;
        const { endsAt } = JSON.parse(m.payload) as { endsAt: number };
        turnEndsAt.value = endsAt;
      });
      r.on('disconnected', ({ reason, error }) => {
        room.value = null;
        // `kicked`: the server ended this fan's turn. `client_initiated`: Leave.
        onDisconnected(reason === 'client_initiated' || reason === 'kicked' ? '' : error ? describeError(error) : `Disconnected: ${reason}.`);
      });
      state.value = 'connected';
      refresh();
      await r.localParticipant.publishCamera().catch((err) => (note.value = `Camera: ${describeError(err)}`));
      await r.localParticipant.publishMicrophone().catch((err) => (note.value = `Microphone: ${describeError(err)}`));
      refresh();
    } catch (err) {
      note.value = describeError(err);
      onDisconnected(note.value);
    }
  }

  /** The room, read so that a computed value follows its changes. */
  const current = () => (version.value >= 0 ? room.value : null);

  /** The talent first, then the fan. */
  const tiles = computed<Tile[]>(() => {
    const r = current();
    if (!r) return [];
    const all = [tileOf(r.localParticipant), ...[...r.remoteParticipants.values()].map(tileOf)];
    return all.sort((a, b) => Number(b.identity === 'talent') - Number(a.identity === 'talent'));
  });
  const playbackBlocked = computed(() => (current()?.playbackBlockedElements.length ?? 0) > 0);

  /** Some browsers play sound only after a click: call this from the click itself. */
  function resumePlayback(): void {
    void room.value?.resumePlayback().then(refresh);
  }

  async function leave(): Promise<void> {
    left = true;
    await room.value?.disconnect();
  }

  onMounted(() => void join());
  onBeforeUnmount(() => {
    left = true;
    void room.value?.disconnect();
  });

  return { state, note, tiles, turnEndsAt, playbackBlocked, resumePlayback, leave };
}
