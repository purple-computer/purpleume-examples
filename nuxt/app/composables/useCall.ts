// useCall: the room as refs and functions. Used only by CallRoom.client.vue,
// which Nuxt renders in the browser alone, so the SDK is never loaded during
// server rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { onBeforeUnmount, readonly, ref, shallowRef } from 'vue';

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** A message for a caught error, by its code. */
export function describeError(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
  // $fetch errors carry the route's JSON answer in data.
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
  return err instanceof Error ? err.message : String(err);
}

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant, label = p.name ?? p.identity): Tile {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
  };
}

export function useCall(roomName: string, displayName: string) {
  // shallowRef: the SDK's Room changes in place and must not be wrapped in a deep proxy.
  const room = shallowRef<Room>();
  const tiles = shallowRef<Tile[]>([]);
  const status = ref<Status>('idle');
  const error = ref('');
  const leftReason = ref('');
  const micMuted = ref(false);
  const cameraOff = ref(false);
  let seat: string | undefined; // lets the server route give this participant a new token on reconnect

  async function getToken(): Promise<string> {
    const answer = await $fetch<{ token: string; seat: string }>('/api/token', {
      method: 'POST',
      body: { room: roomName, name: displayName, seat },
    });
    seat = answer.seat;
    return answer.token;
  }

  function refresh(): void {
    const r = room.value;
    if (!r) {
      tiles.value = [];
      return;
    }
    const me = r.localParticipant;
    tiles.value = [tileOf(me, `${displayName} (you)`), ...[...r.remoteParticipants.values()].map((p) => tileOf(p))];
    micMuted.value = me.getPublication('microphone')?.muted ?? false;
    cameraOff.value = me.getPublication('camera')?.muted ?? false;
  }

  async function join(): Promise<void> {
    if (room.value || status.value === 'connecting') return;
    status.value = 'connecting';
    error.value = '';
    // purpleume:excerpt start
    try {
      // The first token from the server route; with getToken the SDK calls the
      // route again by itself when it has to reconnect.
      const r = await Room.connect(await getToken(), { getToken });
      if (status.value !== 'connecting') {
        await r.disconnect(); // the page was left while connecting
        return;
      }
      room.value = r;
      for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
        r.on(event, refresh);
      }
      r.on('reconnecting', () => (status.value = 'reconnecting'));
      r.on('reconnected', () => {
        status.value = 'connected';
        refresh();
      });
      r.on('disconnected', ({ reason, error: err }) => {
        status.value = 'disconnected';
        leftReason.value = reason;
        if (err) error.value = describeError(err);
        room.value = undefined;
        refresh();
      });
      status.value = 'connected';
      refresh();
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      error.value = describeError(err);
      await room.value?.disconnect();
      room.value = undefined;
      status.value = 'disconnected';
      refresh();
    }
    // purpleume:excerpt end
  }

  async function toggle(source: 'camera' | 'microphone'): Promise<void> {
    const r = room.value;
    if (!r) return;
    const muted = source === 'camera' ? cameraOff.value : micMuted.value;
    try {
      await r.localParticipant.setMuted(source, !muted);
    } catch (err) {
      error.value = describeError(err); // forbidden: the server muted it
    }
    refresh();
  }

  async function leave(): Promise<void> {
    status.value = 'disconnected';
    await room.value?.disconnect();
  }

  // Navigating away (Leave, the back button, another page) leaves the room.
  onBeforeUnmount(() => void leave());

  return {
    tiles,
    status: readonly(status),
    error: readonly(error),
    leftReason: readonly(leftReason),
    micMuted: readonly(micMuted),
    cameraOff: readonly(cameraOff),
    join,
    toggleMicrophone: () => toggle('microphone'),
    toggleCamera: () => toggle('camera'),
    leave,
  };
}
