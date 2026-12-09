<script setup lang="ts">
// The party, with @purpleume/rtc: the player, the playback messages, the late
// joiner's question, drift correction, reactions and the microphone choice.
// The .client suffix keeps it out of server rendering: it uses the camera.
import { PurpleumeError, Room, type RoomEventName, type RoomMessageEvent } from '@purpleume/rtc';

import {
  accept,
  correction,
  decode,
  encode,
  expectedPosition,
  micMuted,
  PLAYBACK_TOPIC,
  REACTION_TOPIC,
  REACTIONS,
  START,
  type Anchored,
  type PlaybackMessage,
  type PlaybackState,
} from '~/utils/playback';
import { tokenSource, type Session } from '~/utils/session';

const props = defineProps<{ session: Session }>();
const emit = defineEmits<{ left: [why: string] }>();

// The room object changes in place. These are the events after which the page
// has something new to show.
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

// shallowRef and markRaw: Vue must not wrap the SDK's objects in proxies.
// `version` tells the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const refresh = () => version.value++;
const note = ref('');

const film = useTemplateRef<HTMLVideoElement>('film');
let anchored: Anchored = { state: START, at: performance.now() };
const playing = ref(false);
const position = ref(0);
const duration = ref(0);
const needsClick = ref(false);
let seeking = false;
// In step with the party: a state arrived, or nobody answered the hello.
let inStep = false;
const floating = ref<{ id: number; emoji: string }[]>([]);
let floatId = 0;

/** Puts the local player where the party is. */
function apply(next: PlaybackState): void {
  anchored = { state: next, at: performance.now() };
  playing.value = next.playing;
  const el = film.value;
  if (!el) return;
  if (Math.abs(el.currentTime - next.position) > 0.25) el.currentTime = next.position;
  if (next.playing) el.play().then(() => (needsClick.value = false), () => (needsClick.value = true));
  else el.pause();
}

/** The state now, with the position moved on while playing. */
function current(): PlaybackState {
  return { playing: anchored.state.playing, position: expectedPosition(anchored, performance.now(), film.value?.duration || Infinity) };
}

function send(message: PlaybackMessage, to?: string): void {
  room.value?.sendMessage(encode(message), { topic: PLAYBACK_TOPIC, to }).catch((err: Error) => console.warn(`${message.t} not sent:`, err.message));
}

/** Someone here pressed play, pause or moved the slider: apply it and tell everyone. */
function command(next: PlaybackState): void {
  apply(next);
  inStep = true;
  send({ t: 'state', ...next });
}

// purpleume:excerpt start
// Playback commands of the others, late joiners asking where the party is,
// and reactions.
function onMessage(ev: RoomMessageEvent): void {
  if (ev.topic === REACTION_TOPIC) {
    if ((REACTIONS as readonly string[]).includes(ev.payload)) floating.value = [...floating.value.slice(-7), { id: ++floatId, emoji: ev.payload }];
    return;
  }
  if (ev.topic !== PLAYBACK_TOPIC) return;
  const message = decode(ev.payload);
  if (message?.t === 'state' && accept(message, inStep)) {
    apply(message);
    inStep = true;
  } else if (message?.t === 'hello' && ev.from && inStep) {
    // Everyone in step answers, to the one who asked only.
    send({ t: 'state', ...current(), reply: true }, ev.from.identity);
  }
}

// When messages open (and again after a reconnect), ask where the party is.
// Nobody answers in an empty room: after two seconds the party is ours, paused at 0.
let helloTimers: ReturnType<typeof setTimeout>[] = [];
function askWhereThePartyIs(r: Room): void {
  helloTimers.forEach(clearTimeout);
  inStep = false;
  const ask = (tries: number) =>
    r.sendMessage(encode({ t: 'hello' }), { topic: PLAYBACK_TOPIC }).catch(() => {
      if (tries < 3) helloTimers.push(setTimeout(() => ask(tries + 1), 1000));
    });
  void ask(1);
  helloTimers = [setTimeout(() => (inStep = true), 2000)];
}
// purpleume:excerpt end

let left = false;
async function join(): Promise<void> {
  const getToken = tokenSource(props.session);
  let r: Room;
  try {
    // Small tiles get a small layer of each camera (adaptiveStream).
    r = await Room.connect(await getToken(), { getToken, messages: true, adaptiveStream: true });
  } catch (err) {
    emit('left', describe(err));
    return;
  }
  if (left) {
    await r.disconnect(); // the page was left while connecting
    return;
  }
  room.value = markRaw(r);
  for (const event of REFRESH_ON) r.on(event, refresh);
  r.on('message', onMessage);
  r.on('messagesState', ({ state }) => {
    if (state === 'open') askWhereThePartyIs(r);
  });
  r.on('disconnected', ({ reason, error }) => {
    room.value = null;
    emit('left', error ? describe(error) : `Left the party: ${reason}`);
  });
  // The first state is set before connect resolves.
  if (r.messagesState === 'open') askWhereThePartyIs(r);
  refresh();
  try {
    // Small tiles: capture a small picture, which also keeps the upload low.
    await r.localParticipant.publishCamera({ width: 640, height: 360 });
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    note.value = `Camera or microphone: ${describe(err)}`;
  }
  refresh();
}

function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This party is full.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

// Every two seconds, bring this player back into line if it drifted.
let driftTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void join();
  driftTimer = setInterval(() => {
    const el = film.value;
    if (!el || el.readyState < 1) return;
    const seek = correction(el.currentTime, anchored, performance.now(), el.duration || Infinity);
    if (seek !== null) el.currentTime = seek;
    if (anchored.state.playing && el.paused) el.play().catch(() => (needsClick.value = true));
  }, 2000);
});
onBeforeUnmount(() => {
  left = true;
  clearInterval(driftTimer);
  helloTimers.forEach(clearTimeout);
  void room.value?.disconnect();
});

// The microphone: each person chooses to mute it while the film plays, and can
// hold Talk to speak anyway.
const muteWhilePlaying = ref(false);
const holdingTalk = ref(false);
const mutedByChoice = ref(false);
const wantMuted = computed(() => micMuted(playing.value, muteWhilePlaying.value, holdingTalk.value, mutedByChoice.value));
const mic = computed(() => {
  void version.value;
  return room.value?.localParticipant.getPublication('microphone');
});
watch([wantMuted, mic], ([muted, pub]) => {
  if (!pub || pub.mutedByPublisher === muted) return;
  // A mute from the server cannot be lifted here: setMuted(false) rejects.
  room.value?.localParticipant
    .setMuted(pub, muted)
    .then(refresh)
    .catch(() => {});
});

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  return {
    people: r ? [r.localParticipant, ...r.remoteParticipants.values()] : [],
    reconnecting: r?.state === 'reconnecting',
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
    canReact: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
    mutedByServer: mic.value?.mutedByServer ?? false,
  };
});

function react(emoji: string): void {
  room.value
    ?.sendMessage(emoji, { topic: REACTION_TOPIC })
    .then(() => (floating.value = [...floating.value.slice(-7), { id: ++floatId, emoji }]))
    .catch(() => {});
}

function resume(): void {
  room.value?.resumePlayback().then(refresh, () => {});
}

/** disconnect() tells the server at once, so the others see you leave. */
function leave(): void {
  void room.value?.disconnect();
}

function onLoaded(e: Event): void {
  duration.value = (e.currentTarget as HTMLVideoElement).duration;
  apply(current()); // a late joiner may have the state before the video
}
function onTime(e: Event): void {
  if (!seeking) position.value = (e.currentTarget as HTMLVideoElement).currentTime;
}
function onSlide(e: Event): void {
  // Moving the slider only moves it; letting go sends one seek, not one per step.
  seeking = true;
  position.value = Number((e.target as HTMLInputElement).value);
}
function commitSeek(): void {
  if (!seeking) return;
  seeking = false;
  command({ playing: playing.value, position: position.value });
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
</script>

<template>
  <p v-if="!room" role="status" id="status">Joining the party...</p>
  <div v-else class="party">
    <section class="screen">
      <video
        id="film"
        ref="film"
        :src="session.video"
        preload="auto"
        playsinline
        @loadedmetadata="onLoaded"
        @timeupdate="onTime"
        @ended="command({ playing: false, position: duration })"
      />
      <div class="floating" aria-hidden="true">
        <span v-for="f in floating" :key="f.id" class="reaction">{{ f.emoji }}</span>
      </div>
      <p class="controls">
        <button id="play" type="button" @click="command({ playing: !playing, position: film?.currentTime ?? 0 })">
          {{ playing ? 'Pause' : 'Play' }}
        </button>
        <input
          id="seek"
          type="range"
          aria-label="Position"
          :min="0"
          :max="duration || 0"
          :step="1"
          :value="Math.min(position, duration || 0)"
          @input="onSlide"
          @pointerup="commitSeek"
          @keyup="commitSeek"
        />
        <span id="time">{{ fmt(position) }} / {{ fmt(duration) }}</span>
        <button v-if="needsClick" type="button" @click="apply(current())">Click to play</button>
        <!-- Some browsers do not play the others' sound until the user clicks something. -->
        <button v-if="view.playbackBlocked" type="button" @click="resume()">Play sound</button>
      </p>
      <p class="controls">
        <button v-for="r in REACTIONS" :key="r" type="button" class="react" :disabled="!view.canReact" @click="react(r)">{{ r }}</button>
      </p>
    </section>
    <aside class="people">
      <p class="controls">
        <button type="button" @click="leave()">Leave</button>
        <button type="button" @click="mutedByChoice = !mutedByChoice">{{ mutedByChoice ? 'Unmute' : 'Mute' }}</button>
        <span role="status" id="status">{{ view.reconnecting ? 'Reconnecting...' : `${view.people.length} watching` }}</span>
      </p>
      <label class="check">
        <input v-model="muteWhilePlaying" type="checkbox" /> Mute my microphone while the film plays
      </label>
      <button
        v-if="muteWhilePlaying && playing"
        type="button"
        class="talk"
        @pointerdown="holdingTalk = true"
        @pointerup="holdingTalk = false"
        @pointerleave="holdingTalk = false"
      >
        Hold to talk
      </button>
      <p v-if="view.mutedByServer" role="alert">Your microphone was muted by the host.</p>
      <p v-if="note" class="note">{{ note }}</p>
      <div class="tiles">
        <PartyTile v-for="p in view.people" :key="p.identity" :participant="p" :version="version" />
      </div>
    </aside>
  </div>
</template>
