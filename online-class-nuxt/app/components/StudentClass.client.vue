<script setup lang="ts">
// A student's side: watching the class, raising a hand, and joining again with
// a new token when the teacher allows or stops them speaking. The .client
// suffix keeps it (and the SDK) out of server rendering.
import type { Room } from '@purpleume/rtc';

import { ConnectQueue, message, moderationPaused, MUTED_BY_TEACHER, post, REFRESH_ON, send, speakNote, spendingLimit, toggleMicrophone, type Line } from '~/lib/classroom';

const props = defineProps<{ name: string }>();
const emit = defineEmits<{ left: [why: string] }>();

type Phase = 'connecting' | 'in-class' | 'stopped';

const TEACHER = 'teacher';
const SPENDING_LIMIT_NOTE = 'The class is not available right now: this site reached its monthly spending limit. Try again later.';

const phase = ref<Phase>('connecting');
const note = ref('');
const room = shallowRef<Room | null>(null);
const version = ref(0);
const lines = ref<Line[]>([]);
let lineId = 0;
const hand = ref(false);
const refresh = () => version.value++;

// Every join and leave gets a new number. Work started for an older number
// stops as soon as it notices.
let generation = 0;
const queue = new ConnectQueue();

async function hangUp(): Promise<void> {
  const r = room.value;
  room.value = null;
  if (r) await r.disconnect();
}

/**
 * Joins the class with a new token. The token says whether this student may
 * publish: to start or stop speaking, the page joins again.
 */
async function join(why: string): Promise<void> {
  const gen = ++generation;
  await hangUp();
  phase.value = 'connecting';
  note.value = why;

  let r: Room | null;
  try {
    r = await queue.connect({ messages: true }, () => gen === generation);
  } catch (err) {
    if (gen !== generation) return;
    phase.value = 'stopped';
    if (spendingLimit(err)) return void (note.value = SPENDING_LIMIT_NOTE);
    const text = message(err);
    if (text.includes('has ended')) return emit('left', 'The class has ended.');
    note.value = `Could not connect: ${text}`;
    return;
  }
  // Left again already: a newer join or the component's unmount came first.
  if (!r) return;
  room.value = r;
  hand.value = false;

  for (const event of REFRESH_ON) r.on(event, refresh);
  r.on('message', ({ payload, topic, from, participant }) => {
    if (topic === 'speak') {
      // Only the server may say this; it sends without `from`. The token is
      // what really decides: a page that rejoins without permission gets a
      // token without the publish grant.
      if (!from) void join(speakNote(payload));
      return;
    }
    if (topic === 'chat' && from) {
      const who = from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student');
      lines.value.push({ id: ++lineId, who, text: payload, mine: false });
    }
  });
  let messagesWereOpen = r.messagesState === 'open';
  r.on('messagesState', ({ state }) => {
    // Messages that arrive while they reconnect are lost. Ask the server
    // whether the teacher changed anything meanwhile.
    if (state === 'open' && messagesWereOpen) void checkPermission(gen);
    if (state === 'open') messagesWereOpen = true;
  });
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    room.value = null;
    if (reason === 'room_closed') return emit('left', 'The class has ended.');
    phase.value = 'stopped';
    if (spendingLimit(error)) note.value = SPENDING_LIMIT_NOTE;
    else if (reason === 'kicked') note.value = 'You were removed from the class.';
    else if (reason === 'replaced') note.value = 'You opened the class in another window.';
    else note.value = `Disconnected: ${reason}.`;
  });

  phase.value = 'in-class';
  if (r.localParticipant.permissions.canPublish) {
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === generation) note.value = `Camera or microphone: ${message(err)}`;
    }
  }
  refresh();
}

async function checkPermission(gen: number): Promise<void> {
  const answer = await $fetch<{ role: string | null; allowed?: boolean }>('/api/me').catch(() => null);
  if (gen !== generation || answer?.role !== 'student') return;
  const canPublish = room.value?.localParticipant.permissions.canPublish ?? false;
  if (answer.allowed !== canPublish) void join(speakNote(JSON.stringify({ allowed: answer.allowed })));
}

async function raiseHand(raised: boolean): Promise<void> {
  const r = room.value;
  if (!r) return;
  try {
    await send(r, JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
    hand.value = raised;
  } catch (err) {
    note.value = `The teacher did not get it: ${message(err)}`;
  }
}

async function toggleMic(): Promise<void> {
  const r = room.value;
  const why = r ? await toggleMicrophone(r) : '';
  if (why) note.value = why;
  refresh();
}

async function leave(): Promise<void> {
  ++generation;
  await hangUp();
  await post('/api/leave');
  emit('left', 'You left the class.');
}

async function sendChat(text: string): Promise<void> {
  const r = room.value;
  if (!r || !text.trim()) return;
  try {
    await send(r, text, { topic: 'chat' });
    lines.value.push({ id: ++lineId, who: 'You', text, mine: true });
  } catch (err) {
    note.value = `The message was not sent: ${message(err)}`;
  }
}

onMounted(() => void join(''));
onBeforeUnmount(() => {
  ++generation;
  void room.value?.disconnect();
});

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  const teacher = r?.remoteParticipants.get(TEACHER);
  const me = r?.localParticipant;
  return {
    teacher,
    me,
    screen: Boolean(teacher?.getPublication('screen')),
    canSpeak: me?.permissions.canPublish ?? false,
    micMuted: me?.getPublication('microphone')?.muted ?? false,
    // The teacher pressed Stop speaking: the server muted the microphone, and
    // the page is about to join again without the right to publish.
    mutedByTeacher: me?.getPublication('microphone')?.mutedByServer ?? false,
    others: r ? [...r.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.publications.size > 0) : [],
    reconnecting: r?.state === 'reconnecting',
    paused: moderationPaused(r ?? null),
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
    canSend: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
  };
});
watch(
  () => view.value.mutedByTeacher,
  (muted) => {
    if (!muted && note.value === MUTED_BY_TEACHER) note.value = '';
  },
);
</script>

<template>
  <p role="status" class="status">
    <template v-if="phase === 'connecting'">Connecting...</template>
    <template v-else-if="phase === 'in-class'">{{ view.reconnecting ? 'Reconnecting...' : view.teacher ? `In class as ${props.name}.` : 'Waiting for the teacher...' }}</template>
    <template v-else>Not connected.</template>
    <template v-if="note">{{ ' ' }}<span class="note">{{ note }}</span></template>
  </p>

  <div class="controls">
    <button v-if="phase === 'in-class' && !view.canSpeak" id="hand" type="button" @click="raiseHand(!hand)">{{ hand ? 'Lower hand' : 'Raise hand' }}</button>
    <button v-if="phase === 'in-class' && view.canSpeak" id="mic" type="button" :disabled="view.mutedByTeacher" @click="toggleMic()">
      {{ view.mutedByTeacher ? 'Muted by the teacher' : view.micMuted ? 'Unmute' : 'Mute' }}
    </button>
    <button v-if="phase === 'stopped'" type="button" @click="join('')">Join again</button>
    <button id="leave" type="button" @click="leave()">Leave</button>
    <!-- Some browsers do not play sound until the user clicks something. -->
    <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Play sound</button>
  </div>

  <p v-if="view.paused" role="status" class="paused">Moderation is paused, so video in this class is not being checked right now.</p>

  <div class="stage">
    <div class="main">
      <ClassTile v-if="view.screen" :participant="view.teacher" label="Teacher's screen" source="screen" :with-audio="false" :version="version" />
      <ClassTile v-else :participant="view.teacher" label="Teacher" :version="version" />
    </div>
    <div class="side">
      <ClassTile v-if="view.screen" :participant="view.teacher" label="Teacher" :version="version" />
      <ClassTile v-if="view.canSpeak" :participant="view.me" label="You" :version="version" />
      <ClassTile v-for="p in view.others" :key="p.identity" :participant="p" :label="p.name ?? 'A student'" :version="version" />
    </div>
  </div>

  <ChatBox v-if="room" :lines="lines" :can-send="view.canSend" @send="sendChat" />
</template>
