<script setup lang="ts">
// The viewer's page: watching, raising a hand, and joining again on stage and
// back, with @purpleume/rtc. The server (server/api) decides what each token
// allows; this component asks it and joins the room. The .client suffix keeps
// it out of server rendering.
import { Room } from '@purpleume/rtc';

import { message, spendingLimit } from '~/composables/rtc-errors';
import { errorOf, post, sleep, watchRoom } from '~/composables/stage-view';

type Phase = 'idle' | 'connecting' | 'watching' | 'stopped';
/** Where the server says this viewer is. */
type Place = 'audience' | 'raised' | 'stage';

const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

const phase = ref<Phase>('idle');
const place = ref<Place>('audience');
const note = ref('');
const name = ref('');
// shallowRef and markRaw: Vue must not wrap the SDK's objects in proxies.
// `version` tells the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const refresh = () => version.value++;

// Every connection gets a new number. Work started for an older number stops
// as soon as it notices.
let generation = 0;

// With getToken, the SDK can fetch a new token when it has to reconnect. The
// server answers with a token for where the viewer is now.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { token: string }).token;
}

async function hangUp(): Promise<void> {
  const r = room.value;
  room.value = null;
  if (r) await r.disconnect();
}

async function join(): Promise<void> {
  const gen = ++generation;
  phase.value = 'connecting';
  note.value = '';
  const res = await post('/api/join', { name: name.value });
  if (gen !== generation) return;
  if (!res.ok) return stopWith(await errorOf(res));
  const body = (await res.json()) as { token: string; state: Place };
  await connect(gen, body.token, body.state);
}

/** Leaves the room and joins again with a token for where the viewer is now. */
async function rejoin(why: string): Promise<void> {
  const gen = ++generation;
  note.value = why;
  phase.value = 'connecting';
  await hangUp();
  const res = await post('/api/token');
  if (gen !== generation) return;
  if (!res.ok) return stopWith(await errorOf(res));
  const body = (await res.json()) as { token: string; state: Place };
  await connect(gen, body.token, body.state);
}

async function connect(gen: number, token: string, state: Place): Promise<void> {
  let r: Room;
  try {
    r = await Room.connect(token, { getToken });
  } catch (err) {
    if (gen !== generation) return;
    return stopWith(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
  }
  if (gen !== generation) return void (await r.disconnect());
  room.value = markRaw(r);
  place.value = state;
  watchRoom(r, refresh);
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    // The room was closed because the account reached its spending limit.
    if (spendingLimit(error)) return void stopWith(SPENDING_LIMIT_NOTE);
    if (reason === 'kicked' && place.value === 'stage') {
      // Moderation removed this guest: off the stage, then watch again.
      if (error?.reason === 'moderation') {
        void post('/api/leave-stage').then(() => rejoin('Your video was flagged by moderation, so you are back in the audience.'));
        return;
      }
      // The host sent this guest back. The server has already moved them to
      // the audience, so the next token is view-only.
      return void rejoin('The host sent you back to the audience.');
    }
    void stopWith(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
  });
  phase.value = 'watching';
  if (state !== 'stage') return;
  try {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
    note.value = 'You are on stage.';
  } catch (err) {
    if (gen === generation) note.value = `Camera or microphone: ${message(err)}. Leave the stage and try again.`;
  }
}

async function stopWith(why: string): Promise<void> {
  ++generation;
  await hangUp();
  note.value = why;
  phase.value = 'stopped';
}

async function raiseHand(raised: boolean): Promise<void> {
  const res = await post('/api/hand', { raised });
  if (res.ok) place.value = ((await res.json()) as { state: Place }).state;
  else note.value = await errorOf(res);
}

async function leaveStage(): Promise<void> {
  const gen = ++generation;
  await hangUp();
  await post('/api/leave-stage');
  if (gen === generation) await rejoin('You left the stage.');
}

// While the hand is up, ask where the viewer is every 2 seconds. When the
// host brings them on stage, join again with a token that can publish. On
// stage, the removal (the `disconnected` event) moves the page.
watch(
  () => phase.value === 'watching' && place.value === 'raised',
  (asking, _old, onCleanup) => {
    if (!asking) return;
    let stop = false;
    onCleanup(() => (stop = true));
    void (async () => {
      while (!stop) {
        await sleep(2000);
        if (stop) return;
        const res = await post('/api/me').catch(() => null);
        if (stop || !res?.ok) continue;
        const { state } = (await res.json()) as { state: Place };
        if (stop || place.value !== 'raised') return;
        if (state === 'stage') return void rejoin('The host brought you on stage.');
        place.value = state;
      }
    })();
  },
);

// Leaving the page leaves the room and turns the camera off.
onBeforeUnmount(() => {
  ++generation;
  void room.value?.disconnect();
});

const view = computed(() => {
  void version.value;
  const r = room.value;
  return {
    reconnecting: r?.state === 'reconnecting',
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
  };
});
</script>

<template>
  <form v-if="phase === 'idle' || phase === 'stopped'" class="join" @submit.prevent="join">
    <p v-if="note" role="status" class="status">{{ note }}</p>
    <label>Your name, shown if you go on stage <input id="name" v-model="name" maxlength="40" placeholder="Guest" /></label>
    <button id="watch">Watch</button>
  </form>
  <template v-else>
    <p role="status" class="status">
      <template v-if="phase === 'connecting'">Connecting...</template>
      <template v-else-if="view.reconnecting">Reconnecting...</template>
      <template v-else-if="place === 'raised'">Your hand is up. The host can bring you on stage.</template>
      <span v-if="note" class="note"> {{ note }}</span>
    </p>
    <div class="controls">
      <button v-if="phase === 'watching' && place === 'audience'" id="raise" type="button" @click="raiseHand(true)">Raise hand</button>
      <button v-if="phase === 'watching' && place === 'raised'" id="lower" type="button" @click="raiseHand(false)">Lower hand</button>
      <button v-if="phase === 'watching' && place === 'stage'" id="leave-stage" type="button" @click="leaveStage()">Leave the stage</button>
      <!-- Some browsers do not play sound until the user clicks something. -->
      <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Play sound</button>
    </div>
    <StageGrid v-if="room" :room="room" :version="version" empty="Waiting for the host to go live." />
  </template>
</template>
