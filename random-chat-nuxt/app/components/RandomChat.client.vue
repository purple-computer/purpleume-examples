<script setup lang="ts">
// Searching, the call, Next, Report and the text chat, with @purpleume/rtc.
// The server (server/api) decides who meets whom; this component only asks it
// and shows the call. The .client suffix keeps it out of server rendering.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { RoomEventName } from '@purpleume/rtc';

import type { Line } from './ChatBox.vue';

type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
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
  'messagesState',
];

/** How long to wait for the other person to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;

const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this site reached its monthly spending limit. Try again later.';

const phase = ref<Phase>('idle');
const note = ref('');
// shallowRef: Vue must not wrap the SDK's objects in proxies. `version` tells
// the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const lines = ref<Line[]>([]);
let lineId = 0;

// Every search, call and stop gets a new number. Work started for an older
// number stops as soon as it notices.
let generation = 0;

const refresh = () => version.value++;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const post = (path: string) => fetch(path, { method: 'POST' });

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

async function hangUp(): Promise<void> {
  const r = room.value;
  room.value = null;
  // disconnect() tells the server at once, so the other person sees us leave.
  if (r) await r.disconnect();
  await post('/api/leave');
}

async function search(gen: number, why: string): Promise<void> {
  lines.value = [];
  note.value = why;
  phase.value = 'searching';
  while (gen === generation) {
    const res = await post('/api/match');
    if (gen !== generation) return;
    const body = await res.json().catch(() => ({}));
    if (res.status === 403) return stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
    if (res.status === 429) {
      await sleep(5000);
      continue;
    }
    if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
    if (body.status === 'matched') return connect(gen, body.token);
    await sleep(1000);
  }
}

async function connect(gen: number, token: string): Promise<void> {
  phase.value = 'connecting';
  let r: Room;
  try {
    r = await Room.connect(token, { getToken, messages: true });
  } catch (err) {
    if (gen !== generation) return;
    if (spendingLimit(err)) return stopWith(SPENDING_LIMIT_NOTE);
    return next(`Could not connect: ${message(err)}`);
  }
  if (gen !== generation) {
    await r.disconnect();
    return;
  }
  room.value = markRaw(r);

  for (const event of REFRESH_ON) r.on(event, refresh);
  r.on('participantJoined', () => (phase.value = 'talking'));
  r.on('participantLeft', ({ reason }) => {
    if (gen !== generation) return;
    const why = reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The other person was removed.' : 'The other person left.';
    void next(why);
  });
  r.on('message', ({ payload, from }) => {
    if (from) lines.value.push({ id: ++lineId, from: 'them', text: payload });
  });
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    // The room was closed because your purpleUMe account reached its
    // spending limit: searching again would not help.
    if (spendingLimit(error)) return void stopWith(SPENDING_LIMIT_NOTE);
    // Removed by the server: reported, or flagged by moderation.
    if (reason === 'kicked') return void stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
    void next(`The call ended: ${reason}.`);
  });

  phase.value = r.remoteParticipants.size > 0 ? 'talking' : 'connecting';
  try {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    if (gen !== generation) return;
    return stopWith(`Camera or microphone: ${message(err)}`);
  }
  refresh();

  // The other person may have closed the page just after the match.
  await sleep(PEER_TIMEOUT_MS);
  if (gen === generation && r.remoteParticipants.size === 0) void next('The other person did not connect.');
}

function start(): void {
  void search(++generation, '');
}

async function next(why: string): Promise<void> {
  const gen = ++generation;
  await hangUp();
  if (gen === generation) void search(gen, why);
}

async function stopWith(why: string): Promise<void> {
  ++generation;
  await hangUp();
  note.value = why;
  phase.value = 'stopped';
}

async function report(): Promise<void> {
  const res = await post('/api/report');
  await next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
}

async function send(text: string): Promise<void> {
  const r = room.value;
  if (!r || !text.trim()) return;
  try {
    await r.sendMessage(text, { topic: 'chat' });
    lines.value.push({ id: ++lineId, from: 'you', text });
  } catch (err) {
    note.value = `The message was not sent: ${message(err)}`;
  }
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  const people = r ? [r.localParticipant, ...r.remoteParticipants.values()] : [];
  return {
    peer: r ? [...r.remoteParticipants.values()][0] : undefined,
    local: r?.localParticipant,
    reconnecting: r?.state === 'reconnecting',
    // The account's moderation is paused (the Free plan's monthly limit, or a
    // sign-up under review): no video is analysed until it resumes. See the README.
    moderationPaused: people.some((p) => p.getPublication('camera')?.moderation === 'paused'),
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
    canSend: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
  };
});
const inCall = computed(() => phase.value === 'connecting' || phase.value === 'talking');

// Leaving the page leaves the call and the queue, and turns the camera off.
const leave = () => navigator.sendBeacon('/api/leave');
onMounted(() => window.addEventListener('pagehide', leave));
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', leave);
  ++generation;
  void room.value?.disconnect();
});
</script>

<template>
  <p role="status" class="status">
    <template v-if="phase === 'idle'">Press Start to meet someone.</template>
    <template v-else-if="phase === 'searching'">Looking for someone...</template>
    <template v-else-if="phase === 'connecting'">Connecting...</template>
    <template v-else-if="phase === 'talking'">{{ view.reconnecting ? 'Reconnecting...' : 'Connected. Say hello.' }}</template>
    <template v-else>Stopped.</template>
    <template v-if="note">{{ ' ' }}<span class="note">{{ note }}</span></template>
  </p>
  <p v-if="room && view.moderationPaused" role="status" class="paused">
    Moderation is paused, so video in this call is not being checked right now.
  </p>

  <div class="controls">
    <button v-if="phase === 'idle' || phase === 'stopped'" type="button" @click="start()">Start</button>
    <button v-if="inCall" type="button" @click="next('You skipped.')">Next</button>
    <button v-if="phase === 'talking' && view.peer" type="button" @click="report()">Report</button>
    <button v-if="phase === 'searching' || inCall" type="button" @click="stopWith('')">Stop</button>
    <!-- Some browsers do not play sound until the user clicks something. -->
    <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Play sound</button>
  </div>

  <div class="stage">
    <ParticipantTile :participant="view.peer" label="Stranger" :version="version" />
    <ParticipantTile :participant="view.local" label="You" :version="version" />
  </div>

  <ChatBox v-if="room" :lines="lines" :can-send="view.canSend" @send="send" />
</template>
