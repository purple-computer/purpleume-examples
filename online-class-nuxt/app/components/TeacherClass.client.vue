<script setup lang="ts">
// The teacher's side: camera, microphone and screen share, the list of
// students with Allow to speak, and the chat. The .client suffix keeps it (and
// the SDK) out of server rendering.
import type { RemoteParticipant, Room } from '@purpleume/rtc';

import { ConnectQueue, message, moderationPaused, post, REFRESH_ON, send, spendingLimit, toggleMicrophone, type Line } from '~/lib/classroom';

const props = defineProps<{ code: string }>();
const emit = defineEmits<{ ended: [why: string] }>();

type Phase = 'connecting' | 'live' | 'stopped';

const SPENDING_LIMIT_NOTE =
  'The class was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.';

const phase = ref<Phase>('connecting');
const note = ref('');
// shallowRef: Vue must not wrap the SDK's objects in proxies. `version` tells
// the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const lines = ref<Line[]>([]);
let lineId = 0;
const hands = ref(new Set<string>());
// Students the teacher has just allowed, until their page has joined again
// and published.
const pending = ref(new Set<string>());
const refresh = () => version.value++;

// Every join and the end of the class get a new number. A join that finishes
// after a newer one started leaves again at once.
let generation = 0;
const queue = new ConnectQueue();

function setIn(set: { value: Set<string> }, id: string, on: boolean) {
  const next = new Set(set.value);
  if (on) next.add(id);
  else next.delete(id);
  set.value = next;
}

async function join(): Promise<void> {
  const gen = ++generation;
  phase.value = 'connecting';
  note.value = '';
  let r: Room | null;
  try {
    r = await queue.connect({ messages: true }, () => gen === generation);
  } catch (err) {
    if (gen !== generation) return;
    phase.value = 'stopped';
    note.value = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
    return;
  }
  // Left again already: a newer join or the component's unmount came first.
  if (!r) return;
  room.value = r;
  for (const event of REFRESH_ON) r.on(event, refresh);
  r.on('participantLeft', ({ participant }) => {
    setIn(hands, participant.identity, false);
    setIn(pending, participant.identity, false);
  });
  r.on('trackPublished', ({ participant }) => setIn(pending, participant.identity, false));
  r.on('message', ({ payload, topic, from, participant }) => {
    if (!from) return;
    if (topic === 'chat') lines.value.push({ id: ++lineId, who: participant?.name ?? 'A student', text: payload, mine: false });
    if (topic === 'hand') {
      let raised = false;
      try {
        raised = JSON.parse(payload).raised === true;
      } catch {
        // Not ours: ignore it.
      }
      setIn(hands, from.identity, raised);
    }
  });
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    room.value = null;
    phase.value = 'stopped';
    if (spendingLimit(error)) note.value = SPENDING_LIMIT_NOTE;
    else note.value = reason === 'replaced' ? 'You opened the class in another window.' : `Disconnected: ${reason}.`;
  });
  phase.value = 'live';
  try {
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    if (gen === generation) note.value = `Camera or microphone: ${message(err)}`;
  }
  refresh();
}

async function shareScreen(): Promise<void> {
  const r = room.value;
  if (!r) return;
  try {
    // From the click handler: browsers open the picker only for a user action.
    await r.localParticipant.publishScreen({ contentHint: 'detail' });
  } catch (err) {
    note.value = `Screen share: ${message(err)}`;
  }
  refresh();
}

async function stopSharing(): Promise<void> {
  await room.value?.localParticipant.unpublish('screen');
  refresh();
}

async function toggleMic(): Promise<void> {
  const r = room.value;
  const why = r ? await toggleMicrophone(r) : '';
  if (why) note.value = why;
  refresh();
}

async function setSpeaking(student: RemoteParticipant, allowed: boolean): Promise<void> {
  const res = await post('/api/speak', { identity: student.identity, allowed });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    note.value = body.error ?? `The server answered ${res.status}.`;
    return;
  }
  setIn(hands, student.identity, false);
  setIn(pending, student.identity, allowed);
  note.value = body.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`;
}

async function endClass(): Promise<void> {
  ++generation;
  const r = room.value;
  room.value = null;
  await post('/api/end');
  if (r) await r.disconnect();
  emit('ended', 'You ended the class.');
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

onMounted(() => void join());
onBeforeUnmount(() => {
  ++generation;
  const r = room.value;
  room.value = null;
  void r?.disconnect();
});

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  const me = r?.localParticipant;
  const students = r ? [...r.remoteParticipants.values()] : [];
  return {
    me,
    students,
    speakers: students.filter((s) => s.publications.size > 0),
    sharing: Boolean(me?.getPublication('screen')),
    micMuted: me?.getPublication('microphone')?.muted ?? false,
    reconnecting: r?.state === 'reconnecting',
    paused: moderationPaused(r),
    playbackBlocked: (r?.playbackBlockedElements.length ?? 0) > 0,
    canSend: r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
  };
});
const link = computed(() => `${window.location.origin}/?code=${props.code}`);
const plural = (n: number) => `${n} student${n === 1 ? '' : 's'}`;
</script>

<template>
  <p class="code">
    Class code <b data-testid="class-code">{{ code }}</b>. Students join at <a :href="link">{{ link }}</a>
  </p>
  <p role="status" class="status">
    <template v-if="phase === 'connecting'">Connecting...</template>
    <template v-else-if="phase === 'live'">{{ view.reconnecting ? 'Reconnecting...' : `Live. ${plural(view.students.length)} in class.` }}</template>
    <template v-else>Not connected.</template>
    <template v-if="note">{{ ' ' }}<span class="note">{{ note }}</span></template>
  </p>

  <div class="controls">
    <button v-if="phase === 'live' && !view.sharing" type="button" @click="shareScreen()">Share screen</button>
    <button v-if="phase === 'live' && view.sharing" type="button" @click="stopSharing()">Stop sharing</button>
    <button v-if="phase === 'live'" type="button" @click="toggleMic()">{{ view.micMuted ? 'Unmute' : 'Mute' }}</button>
    <button v-if="phase === 'stopped'" type="button" @click="join()">Join again</button>
    <button type="button" @click="endClass()">End class</button>
    <!-- Some browsers do not play sound until the user clicks something. -->
    <button v-if="room && view.playbackBlocked" type="button" @click="room.resumePlayback().then(refresh)">Play sound</button>
  </div>

  <p v-if="view.paused" role="status" class="paused">Moderation is paused, so video in this class is not being checked right now.</p>

  <div class="stage">
    <div class="main">
      <ClassTile v-if="view.sharing" :participant="view.me" label="Your screen" source="screen" :version="version" />
      <ClassTile v-else :participant="view.me" label="You" :version="version" />
    </div>
    <div class="side">
      <ClassTile v-if="view.sharing" :participant="view.me" label="You" :version="version" />
      <ClassTile v-for="s in view.speakers" :key="s.identity" :participant="s" :label="s.name ?? 'A student'" :version="version" />
    </div>
  </div>

  <section class="students" aria-label="Students">
    <h2>Students</h2>
    <p v-if="view.students.length === 0" class="note">Nobody has joined yet. Give the students the class code.</p>
    <ul>
      <li v-for="s in view.students" :key="s.identity" :data-identity="s.identity">
        <span>
          {{ s.name ?? 'A student' }}<span v-if="hands.has(s.identity)" class="hand"> raised a hand</span>
        </span>
        <button v-if="s.publications.size > 0 || pending.has(s.identity)" type="button" class="stop" @click="setSpeaking(s, false)">Stop speaking</button>
        <button v-else type="button" class="allow" @click="setSpeaking(s, true)">Allow to speak</button>
      </li>
    </ul>
  </section>

  <ChatBox v-if="room" :lines="lines" :can-send="view.canSend" @send="sendChat" />
</template>
