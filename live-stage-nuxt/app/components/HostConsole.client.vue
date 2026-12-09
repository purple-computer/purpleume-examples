<script setup lang="ts">
// The host's page: sign-in, going live, the OBS settings, raised hands and
// the stage. The .client suffix keeps the SDK out of server rendering.
import { Room } from '@purpleume/rtc';

import { message, spendingLimit } from '~/composables/rtc-errors';
import { errorOf, post, sleep, watchRoom } from '~/composables/stage-view';

type Person = { id: string; name: string; identity?: string };
type Whip = { server: string; token: string; hours: number };

const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

// null until the first answer of /api/host/stage says whether the cookie is valid.
const signedIn = ref<boolean | null>(null);
const note = ref('');
const passcode = ref('');
const signInError = ref('');
const hands = ref<Person[]>([]);
const stage = ref<Person[]>([]);
const whip = ref<Whip | null>(null);
const room = shallowRef<Room | null>(null);
const version = ref(0);
const refresh = () => version.value++;

async function getToken(): Promise<string> {
  const res = await post('/api/host/token');
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { token: string }).token;
}

// Raised hands and the stage, every 2 seconds. A 401 means "not signed in".
watch(
  signedIn,
  (value, _old, onCleanup) => {
    if (value === false) return;
    let stop = false;
    onCleanup(() => (stop = true));
    void (async () => {
      while (!stop) {
        const res = await post('/api/host/stage').catch(() => null);
        if (stop) return;
        if (res?.status === 401) return void (signedIn.value = false);
        if (res && !res.ok && signedIn.value === null) {
          // A missing setting, for example: say what the server said.
          note.value = await errorOf(res);
          return void (signedIn.value = false);
        }
        if (res?.ok) {
          const body = (await res.json()) as { hands: Person[]; stage: Person[] };
          signedIn.value = true;
          hands.value = body.hands;
          stage.value = body.stage;
        }
        await sleep(2000);
      }
    })();
  },
  { immediate: true },
);

// Joins the room as soon as the host is signed in: to see the guests, and to
// go live with the camera.
watch(signedIn, (value, _old, onCleanup) => {
  if (!value) return;
  let cancelled = false;
  let joined: Room | undefined;
  onCleanup(() => {
    cancelled = true;
    void joined?.disconnect();
    room.value = null;
  });
  void (async () => {
    try {
      const r = await Room.connect(await getToken(), { getToken });
      if (cancelled) return void r.disconnect();
      joined = r;
      watchRoom(r, refresh);
      r.on('disconnected', ({ reason, error }) => {
        note.value = spendingLimit(error)
          ? SPENDING_LIMIT_NOTE
          : `Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`;
        room.value = null;
      });
      room.value = markRaw(r);
    } catch (err) {
      if (!cancelled) note.value = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
    }
  })();
});

async function signIn(): Promise<void> {
  const res = await post('/api/host/sign-in', { passcode: passcode.value });
  if (!res.ok) return void (signInError.value = await errorOf(res));
  passcode.value = '';
  signInError.value = '';
  note.value = '';
  signedIn.value = true;
}

async function signOut(): Promise<void> {
  await post('/api/host/sign-out');
  whip.value = null;
  signedIn.value = false;
}

async function goLive(): Promise<void> {
  const r = room.value;
  if (!r) return;
  try {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
    note.value = '';
  } catch (err) {
    note.value = `Camera or microphone: ${message(err)}`;
  }
  refresh();
}

async function stopCamera(): Promise<void> {
  const r = room.value;
  if (!r) return;
  await r.localParticipant.unpublish('camera');
  await r.localParticipant.unpublish('microphone');
  refresh();
}

async function act(path: string, viewer: string): Promise<void> {
  const res = await post(path, { viewer });
  note.value = res.ok ? '' : await errorOf(res);
}

async function showWhip(): Promise<void> {
  const res = await post('/api/host/whip');
  if (res.ok) whip.value = (await res.json()) as Whip;
  else note.value = await errorOf(res);
}

const view = computed(() => {
  void version.value;
  const r = room.value;
  return {
    live: r ? r.localParticipant.publications.size > 0 : false,
    inRoom: new Set(r ? [...r.remoteParticipants.values()].map((p) => p.identity) : []),
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
  };
});

onBeforeUnmount(() => void room.value?.disconnect());
</script>

<template>
  <p v-if="signedIn === null">Loading...</p>
  <template v-else-if="!signedIn">
    <p v-if="note" role="alert">{{ note }}</p>
    <form class="join" @submit.prevent="signIn">
      <p v-if="signInError" role="alert">{{ signInError }}</p>
      <label>Host passcode <input id="passcode" v-model="passcode" type="password" autocomplete="current-password" /></label>
      <button id="sign-in">Sign in</button>
    </form>
  </template>
  <template v-else>
    <p role="status" class="status">
      <template v-if="!room && !note">Connecting...</template>
      <template v-else-if="room">{{ view.live ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.' }}</template>
      <span v-if="note" class="note"> {{ note }}</span>
    </p>

    <div class="controls">
      <button v-if="room && !view.live" id="go-live" type="button" @click="goLive()">Go live with camera</button>
      <button v-if="room && view.live" id="stop-camera" type="button" @click="stopCamera()">Stop camera</button>
      <button v-if="!whip" id="obs" type="button" @click="showWhip()">Broadcast from OBS</button>
      <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Play sound</button>
      <button id="sign-out" type="button" @click="signOut()">Sign out</button>
    </div>

    <section v-if="whip" class="whip" aria-label="OBS settings">
      <p>
        In OBS, open <b>Settings &gt; Stream</b>, choose the service <b>WHIP</b> and enter these. OBS can connect with this token for {{ whip.hours }} hours.
        Treat it like a password. Stop the camera here first: the page and OBS would both be on stage.
      </p>
      <label>Server <input id="whip-server" readonly :value="whip.server" @focus="($event.target as HTMLInputElement).select()" /></label>
      <label>Bearer Token <input id="whip-token" readonly type="password" :value="whip.token" @focus="($event.target as HTMLInputElement).select()" /></label>
    </section>

    <div class="host">
      <div><StageGrid v-if="room" :room="room" :version="version" empty="Nobody is on stage." /></div>
      <aside>
        <h2>Raised hands</h2>
        <p v-if="hands.length === 0" class="note">None.</p>
        <ul v-else class="people">
          <li v-for="p in hands" :key="p.id">
            {{ p.name || 'Guest' }} <button type="button" class="bring" @click="act('/api/host/bring', p.id)">Bring on stage</button>
          </li>
        </ul>
        <h2>On stage</h2>
        <p v-if="stage.length === 0" class="note">No guests.</p>
        <ul v-else class="people">
          <li v-for="p in stage" :key="p.id">
            {{ p.name || 'Guest' }}<span v-if="p.identity && !view.inRoom.has(p.identity)" class="note"> (joining)</span>
            <button type="button" class="send-back" @click="act('/api/host/send-back', p.id)">Send back</button>
          </li>
        </ul>
      </aside>
    </div>
  </template>
</template>
