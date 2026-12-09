<script setup lang="ts">
// The call screen: the other person's video, your own preview, mute buttons,
// Hang up and Report. It joins when it is mounted and leaves when it is
// unmounted, so your app ends the call by no longer showing it.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { RoomEventName } from '@purpleume/rtc';

/** How a call ended without the user pressing Hang up or Report. */
export type CallEnd =
  | { kind: 'peer_left' } // the other person hung up or closed the page
  | { kind: 'peer_removed' } // the other person was removed (reported, or by moderation)
  | { kind: 'removed' } // the user was removed from the call
  | { kind: 'failed'; message: string }; // could not join, or the connection was lost for good

const props = defineProps<{
  /**
   * Fetches a connection token for this call from your server. Called to join
   * and again when a reconnect needs a fresh token.
   */
  getToken: () => Promise<string>;
  /** The other person's name, as your app shows it. */
  peerName: string;
  /** The user confirmed a report. Remove the other person on your server here; the component leaves the room when this is done. */
  onReport: () => void | Promise<void>;
}>();
const emit = defineEmits<{
  /** The user pressed Hang up. The component has already left the room. */
  hangUp: [];
  /** The call ended in another way. The component has already left the room or is leaving. */
  ended: [end: CallEnd];
}>();

// The room object changes in place. These are the events after which the
// screen has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

// shallowRef: Vue must not wrap the SDK's objects in proxies. `version` tells
// the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const refresh = () => version.value++;
const deviceError = ref('');
const confirmReport = ref(false);
const pending = ref(false);

// Report each end once: the room and the buttons can both see it.
let done = false;
function end(e: CallEnd): void {
  if (done) return;
  done = true;
  emit('ended', e);
}

// purpleume:excerpt start
async function join(): Promise<void> {
  let r: Room;
  try {
    r = await Room.connect(await props.getToken(), { getToken: props.getToken });
  } catch (err) {
    return end({ kind: 'failed', message: describe(err) });
  }
  // Unmounted while joining: leave at once.
  if (unmounted) return void r.disconnect();
  room.value = markRaw(r);
  for (const event of REFRESH_ON) r.on(event, refresh);

  r.on('participantLeft', ({ reason }) => {
    // replaced: the same person joined again from another device.
    // reconnect: they lost the connection for a moment and may come back.
    if (reason === 'replaced' || reason === 'reconnect') return;
    end(reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? { kind: 'peer_removed' } : { kind: 'peer_left' });
  });
  r.on('disconnected', ({ reason, error }) => {
    refresh();
    if (reason === 'client_initiated') return;
    // The room was closed because your purpleUMe account reached its
    // spending limit (describe() words it).
    if (spendingLimit(error)) return end({ kind: 'failed', message: describe(error) });
    // kicked: the server removed us (a report, or moderation).
    end(reason === 'kicked' ? { kind: 'removed' } : { kind: 'failed', message: error ? describe(error) : reason });
  });

  // Camera and microphone once joined. A refusal is shown on the screen.
  try {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    deviceError.value = describe(err);
  }
  refresh();
}
// purpleume:excerpt end

async function hangUp(): Promise<void> {
  done = true;
  await room.value?.disconnect();
  emit('hangUp');
}

async function report(): Promise<void> {
  done = true;
  // Report first: the server removes the other person while they are still
  // in the call, so they cannot just stay in the room.
  try {
    await props.onReport();
  } finally {
    await room.value?.disconnect();
  }
}

async function toggle(source: 'camera' | 'microphone'): Promise<void> {
  const r = room.value;
  const publication = r?.localParticipant.getPublication(source);
  if (!r || !publication) return;
  pending.value = true;
  try {
    await r.localParticipant.setMuted(publication, !publication.mutedByPublisher);
  } finally {
    pending.value = false;
    refresh();
  }
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): err is PurpleumeError {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

function describe(err: unknown): string {
  if (spendingLimit(err)) return 'this app reached its monthly spending limit. Try again later.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  const peer = r ? [...r.remoteParticipants.values()][0] : undefined;
  const peerCamera = peer?.getPublication('camera');
  const camera = r?.localParticipant.getPublication('camera');
  const microphone = r?.localParticipant.getPublication('microphone');
  const state = r?.state ?? 'connecting';
  // Someone muted your track through the REST API. Only the server can lift
  // that mute, so the buttons do not pretend to.
  const byServer = [microphone?.mutedByServer && 'microphone', camera?.mutedByServer && 'camera'].filter(Boolean).join(' and ');
  return {
    status: state === 'connecting' ? 'Connecting...' : state === 'reconnecting' ? 'Reconnecting...' : !peer && state === 'connected' ? `Waiting for ${props.peerName}...` : '',
    peer,
    peerVideo: peerCamera?.track && !peerCamera.muted ? peerCamera.track : undefined,
    peerAudio: peer?.getPublication('microphone')?.track,
    peerCameraOff: !!peer && (!peerCamera || peerCamera.muted),
    // purpleUMe blurs or blacks out flagged video by itself; these are only
    // the words over it.
    peerFlagged: peerCamera?.moderation === 'flagged',
    selfVideo: camera && !camera.muted ? camera.track : undefined,
    selfFlagged: camera?.moderation === 'flagged',
    camera,
    microphone,
    // The account's moderation is paused (the Free plan's monthly limit, or a
    // sign-up under review): no video is analysed until it resumes.
    moderationPaused: peerCamera?.moderation === 'paused' || camera?.moderation === 'paused',
    byServer,
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
  };
});

let unmounted = false;
onMounted(() => void join());
onBeforeUnmount(() => {
  unmounted = true;
  done = true;
  void room.value?.disconnect();
});
</script>

<template>
  <section class="dc-call" :aria-label="`Call with ${peerName}`">
    <div class="dc-remote">
      <CallMedia v-if="view.peerVideo" :track="view.peerVideo" data-testid="remote-video" />
      <CallMedia v-if="view.peerAudio" :track="view.peerAudio" />
      <p v-if="view.peerCameraOff" class="dc-center">{{ peerName }} has the camera off</p>
      <p v-if="view.peerFlagged" class="dc-concealed" role="status">Video hidden by moderation</p>
      <p class="dc-name">{{ peerName }}</p>
      <p v-if="view.status" class="dc-center" role="status">{{ view.status }}</p>
    </div>

    <div class="dc-self">
      <CallMedia v-if="view.selfVideo" :track="view.selfVideo" data-testid="local-video" />
      <p v-else class="dc-center">Camera off</p>
      <p v-if="view.selfFlagged" class="dc-concealed" role="status">Your video is hidden by moderation</p>
    </div>

    <p v-if="deviceError" class="dc-error" role="alert">Camera or microphone: {{ deviceError }}</p>
    <p v-if="view.moderationPaused" class="dc-notice" role="status">Moderation is paused, so video in this call is not being checked right now.</p>
    <p v-if="view.byServer" class="dc-notice" role="status">
      Your {{ view.byServer }} {{ view.byServer.includes(' and ') ? 'are' : 'is' }} muted by the app, and only the app can turn
      {{ view.byServer.includes(' and ') ? 'them' : 'it' }} back on.
    </p>

    <div class="dc-controls">
      <button
        type="button"
        :aria-pressed="!!view.microphone?.mutedByPublisher"
        :disabled="!view.microphone || pending || view.microphone.mutedByServer"
        @click="toggle('microphone')"
      >
        {{ view.microphone?.mutedByPublisher ? 'Unmute' : 'Mute' }}
      </button>
      <button type="button" :aria-pressed="!!view.camera?.mutedByPublisher" :disabled="!view.camera || pending || view.camera.mutedByServer" @click="toggle('camera')">
        {{ view.camera?.mutedByPublisher ? 'Camera on' : 'Camera off' }}
      </button>
      <!-- Some browsers do not play sound until the user clicks something. -->
      <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Turn on the sound</button>
      <button type="button" class="dc-hang-up" @click="hangUp()">Hang up</button>
      <span v-if="confirmReport" class="dc-confirm">
        Report {{ peerName }} and end the call?
        <button type="button" class="dc-danger" @click="report()">Report</button>
        <button type="button" @click="confirmReport = false">Cancel</button>
      </span>
      <button v-else type="button" class="dc-report" @click="confirmReport = true">Report</button>
    </div>
  </section>
</template>

<style src="./call.css"></style>
