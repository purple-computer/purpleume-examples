// useVisitCall: the visit as refs and functions, the same for both sides.
// Used only by VisitCall.client.vue, which Nuxt renders in the browser alone,
// so the SDK is never loaded during server rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { onBeforeUnmount, readonly, ref, shallowRef } from 'vue';

import { describeError } from '../utils/describe-error';

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
}

export interface ChatLine {
  who: string;
  text: string;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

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

/**
 * Sends a chat line. Right after joining, the message channel can still be
 * opening and the send fails with not_connected: wait a little and try again.
 */
export async function sendWithRetry(send: () => Promise<unknown>, attempts = 4, delayMs = 500): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await send();
      return;
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected' || attempt >= attempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs * attempt));
    }
  }
}

/**
 * @param tokenPath the server route that mints this side's token: it checks
 *   the cookie and the visit every time, also when the SDK reconnects.
 */
export function useVisitCall(tokenPath: string) {
  // shallowRef: the SDK's Room changes in place and must not be wrapped in a deep proxy.
  const room = shallowRef<Room>();
  const peer = shallowRef<Tile>();
  const self = shallowRef<Tile>();
  const lines = ref<ChatLine[]>([]);
  const status = ref<Status>('idle');
  const error = ref('');
  const endReason = ref('');
  const peerLeft = ref('');
  const micMuted = ref(false);
  const cameraOff = ref(false);
  const soundBlocked = ref(false);

  const getToken = async () => (await $fetch<{ token: string }>(tokenPath, { method: 'POST' })).token;

  function refresh(): void {
    const r = room.value;
    const other = r ? [...r.remoteParticipants.values()][0] : undefined;
    peer.value = other ? tileOf(other) : undefined;
    self.value = r ? tileOf(r.localParticipant, 'You') : undefined;
    micMuted.value = r?.localParticipant.getPublication('microphone')?.muted ?? false;
    cameraOff.value = r?.localParticipant.getPublication('camera')?.muted ?? false;
  }

  async function join(): Promise<void> {
    if (room.value || status.value === 'connecting') return;
    status.value = 'connecting';
    error.value = '';
    try {
      // getToken: the SDK calls the same route by itself when it reconnects.
      const r = await Room.connect(await getToken(), { getToken, messages: true });
      if (status.value !== 'connecting') {
        await r.disconnect(); // the page was left while connecting
        return;
      }
      room.value = r;
      for (const e of ['trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) r.on(e, refresh);
      r.on('participantJoined', () => {
        peerLeft.value = '';
        refresh();
      });
      r.on('participantLeft', ({ reason }) => {
        peerLeft.value = reason ?? 'left';
        refresh();
      });
      r.on('message', ({ payload, topic, participant }) => {
        if (topic === 'chat') lines.value = [...lines.value, { who: participant?.name ?? 'Them', text: payload }];
      });
      r.on('playbackBlocked', () => (soundBlocked.value = true));
      r.on('reconnecting', () => (status.value = 'reconnecting'));
      r.on('reconnected', () => {
        status.value = 'connected';
        refresh();
      });
      r.on('disconnected', ({ reason, error: err }) => {
        status.value = 'disconnected';
        endReason.value = reason;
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
  }

  async function say(text: string): Promise<void> {
    const r = room.value;
    const line = text.trim().slice(0, 500);
    if (!r || !line) return;
    try {
      await sendWithRetry(() => r.sendMessage(line, { topic: 'chat' }));
      lines.value = [...lines.value, { who: 'You', text: line }];
    } catch (err) {
      error.value = `The message was not sent: ${describeError(err)}`;
    }
  }

  async function toggle(source: 'camera' | 'microphone'): Promise<void> {
    const r = room.value;
    if (!r) return;
    const muted = source === 'camera' ? cameraOff.value : micMuted.value;
    try {
      await r.localParticipant.setMuted(source, !muted);
    } catch (err) {
      error.value = describeError(err);
    }
    refresh();
  }

  async function resumeSound(): Promise<void> {
    await room.value?.resumePlayback();
    soundBlocked.value = false;
  }

  async function leave(): Promise<void> {
    status.value = 'disconnected';
    await room.value?.disconnect();
  }

  // Navigating away leaves the room.
  onBeforeUnmount(() => void leave());

  return {
    peer,
    self,
    lines: readonly(lines),
    status: readonly(status),
    error: readonly(error),
    endReason: readonly(endReason),
    peerLeft: readonly(peerLeft),
    micMuted: readonly(micMuted),
    cameraOff: readonly(cameraOff),
    soundBlocked: readonly(soundBlocked),
    join,
    say,
    toggleMicrophone: () => toggle('microphone'),
    toggleCamera: () => toggle('camera'),
    resumeSound,
    leave,
  };
}
