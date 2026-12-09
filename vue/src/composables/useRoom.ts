// useRoom: everything the call needs from @purpleume/rtc, as refs and functions.
// Components read the refs and call the functions; none of them imports the SDK.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { onUnmounted, readonly, ref, shallowRef } from 'vue';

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
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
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

export function useRoom(roomName: string, displayName: string) {
  // The SDK's Room changes in place. A shallowRef holds it as it is: a plain
  // ref would wrap it in a deep proxy and walk into its internals.
  const room = shallowRef<Room>();
  // Replaced, never mutated, so the grid re-renders on every room event.
  const tiles = shallowRef<Tile[]>([]);
  const status = ref<Status>('idle');
  const error = ref('');
  const leftReason = ref('');
  const micMuted = ref(false);
  const cameraOff = ref(false);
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
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const r = await Room.connect(await getToken(), { getToken });
      if (status.value !== 'connecting') {
        // The component unmounted while connecting.
        await r.disconnect();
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
        if (err) error.value = describe(err);
        room.value = undefined;
        refresh();
      });
      status.value = 'connected';
      refresh();
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      error.value = describe(err);
      await room.value?.disconnect();
      room.value = undefined;
      status.value = 'disconnected';
      refresh();
    }
    // purpleume:excerpt end
  }

  // Mute keeps the track published and sends nothing; the indicator stays on.
  async function toggleMicrophone(): Promise<void> {
    const r = room.value;
    if (!r) return;
    try {
      await r.localParticipant.setMuted('microphone', !micMuted.value);
    } catch (err) {
      error.value = describe(err); // forbidden: the server muted this microphone
    }
    refresh();
  }

  async function toggleCamera(): Promise<void> {
    const r = room.value;
    if (!r) return;
    await r.localParticipant.setMuted('camera', !cameraOff.value).catch((err: unknown) => (error.value = describe(err)));
    refresh();
  }

  async function leave(): Promise<void> {
    status.value = 'disconnected';
    await room.value?.disconnect();
  }

  // Leaving the call view (Leave, the back button, another route) leaves the room.
  onUnmounted(() => void leave());

  return {
    tiles,
    status: readonly(status),
    error: readonly(error),
    leftReason: readonly(leftReason),
    micMuted: readonly(micMuted),
    cameraOff: readonly(cameraOff),
    join,
    toggleMicrophone,
    toggleCamera,
    leave,
  };
}
