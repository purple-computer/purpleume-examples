<script setup lang="ts">
// The webinar, with @purpleume/rtc: the presenters' cameras and slides, the
// question box, the presenters' queue and the questions on stage. The
// .client suffix keeps it out of server rendering: it uses the camera.
import { PurpleumeError, Room, type RoomEventName, type RoomMessageEvent } from '@purpleume/rtc';

import { isPresenter, MAX_QUESTION, type Question, type Role, type StageQuestion } from '../../shared/roles';

const props = defineProps<{ role: Role; name: string }>();

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

type Incoming = { key: string; text: string; asker: string };

// shallowRef and markRaw: Vue must not wrap the SDK's objects in proxies.
// `version` tells the template when the room changed inside.
const room = shallowRef<Room | null>(null);
const version = ref(0);
const refresh = () => version.value++;
const status = ref('Connecting...');
const note = ref('');
const incoming = ref<Incoming[]>([]);
const onStage = ref<StageQuestion[]>([]);
const question = ref('');

// The SDK calls this again by itself when it has to reconnect.
async function getToken(): Promise<string> {
  return (await $fetch<{ token: string }>('/api/token', { method: 'POST' })).token;
}

function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

function onMessage({ topic, payload, from, participant }: RoomMessageEvent): void {
  // Questions come from attendees, to presenters only (see `to` in ask()).
  if (topic === 'question' && from && props.role === 'presenter') {
    const q = parse<Question>(payload);
    if (!q || typeof q.text !== 'string' || typeof q.id !== 'string') return;
    const key = `${from.identity}:${q.id}`;
    if (!incoming.value.some((x) => x.key === key)) incoming.value = [...incoming.value, { key, text: q.text.slice(0, MAX_QUESTION), asker: participant?.name ?? from.identity }];
  }
  // Stage and votes are sent by the server only: no `from`.
  if (topic === 'stage' && !from) {
    const q = parse<StageQuestion>(payload);
    if (!q) return;
    if (!onStage.value.some((x) => x.key === q.key)) onStage.value = [q, ...onStage.value];
    incoming.value = incoming.value.filter((x) => x.key !== q.key);
  }
  if (topic === 'votes' && !from) {
    const v = parse<{ key: string; votes: number }>(payload);
    if (v) onStage.value = onStage.value.map((q) => (q.key === v.key ? { ...q, votes: Math.max(q.votes, v.votes) } : q));
  }
}

let left = false;
onMounted(async () => {
  let r: Room;
  try {
    r = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    status.value = `Could not join: ${message(err)}`;
    return;
  }
  if (left) {
    await r.disconnect(); // the page was left while connecting
    return;
  }
  room.value = markRaw(r);
  for (const e of REFRESH_ON) r.on(e, refresh);
  r.on('disconnected', ({ reason }) => {
    status.value = `The webinar ended for you: ${reason}.`;
    refresh();
  });
  r.on('message', onMessage);
  status.value = props.role === 'presenter' ? 'Live: you are presenting.' : 'Watching.';
  // Questions approved before this page joined.
  const before = await $fetch<{ questions: StageQuestion[] }>('/api/stage').catch(() => null);
  if (before) onStage.value = [...onStage.value, ...before.questions.filter((q) => !onStage.value.some((x) => x.key === q.key))];
  if (props.role === 'presenter') {
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      note.value = `Camera or microphone: ${message(err)}`;
    }
  }
  refresh();
});
onBeforeUnmount(() => {
  left = true;
  void room.value?.disconnect();
});

// What the template shows, read again whenever `version` changes.
const view = computed(() => {
  void version.value;
  const r = room.value;
  if (!r) return null;
  const presenters = [r.localParticipant, ...r.remoteParticipants.values()].filter((p) => isPresenter(p.identity));
  return {
    presenters,
    slides: presenters.map((p) => p.getPublication('screen')?.track).find((t) => t),
    sharing: !!r.localParticipant.getPublication('screen'),
    count: r.remoteParticipants.size + 1,
    reconnecting: r.state === 'reconnecting',
    ended: r.state === 'disconnected',
    playbackBlocked: r.playbackBlockedElements.length > 0,
    canSend: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
  };
});
const ranked = computed(() => [...onStage.value].sort((a, b) => b.votes - a.votes));

async function toggleSlides(): Promise<void> {
  const r = room.value;
  if (!r) return;
  try {
    if (view.value?.sharing) await r.localParticipant.unpublish('screen');
    // From a click: browsers ask which tab or window to share.
    else await r.localParticipant.publishScreen();
  } catch (err) {
    note.value = `Share slides: ${message(err)}`;
  }
  refresh();
}

async function ask(): Promise<void> {
  const r = room.value;
  const text = question.value.trim();
  if (!r || !text) return;
  // To the presenters only: other attendees do not see unapproved questions.
  const to = [...r.remoteParticipants.values()]
    .filter((p) => isPresenter(p.identity))
    .map((p) => p.identity)
    .slice(0, 16);
  if (to.length === 0) {
    note.value = 'No presenter is in the room yet.';
    return;
  }
  try {
    const q: Question = { id: crypto.randomUUID().slice(0, 8), text: text.slice(0, MAX_QUESTION) };
    await r.sendMessage(JSON.stringify(q), { topic: 'question', to });
    question.value = '';
    note.value = 'Your question was sent to the presenters.';
  } catch (err) {
    note.value = `The question was not sent: ${message(err)}`;
  }
}

// A presenter approves: the server keeps the question and sends it to
// everyone through the REST API (topic "stage").
async function approve(q: Incoming): Promise<void> {
  await $fetch('/api/stage', { method: 'POST', body: q }).catch((err) => (note.value = errorOf(err, 'Not approved.')));
}

async function upvote(key: string): Promise<void> {
  await $fetch('/api/vote', { method: 'POST', body: { key } }).catch((err) => (note.value = errorOf(err, 'The vote did not count.')));
}

function dismiss(key: string): void {
  incoming.value = incoming.value.filter((x) => x.key !== key);
}

function resume(): void {
  room.value?.resumePlayback().then(refresh, () => {});
}

function leave(): void {
  void room.value?.disconnect();
}

function errorOf(err: unknown, fallback: string): string {
  return (err as { data?: { error?: string } }).data?.error ?? fallback;
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}
</script>

<template>
  <p v-if="!view" role="status" id="status">{{ status }}</p>
  <main v-else :class="role">
    <p role="status" id="status">
      {{ view.reconnecting ? 'Reconnecting...' : status }} {{ name }} · {{ view.count }} in the room
      <span v-if="note" class="note"> {{ note }}</span>
    </p>
    <div v-if="!view.ended" class="controls">
      <button v-if="role === 'presenter'" id="slides" type="button" @click="toggleSlides()">
        {{ view.sharing ? 'Stop sharing' : 'Share slides' }}
      </button>
      <!-- Some browsers do not play sound until the user clicks something. -->
      <button v-if="view.playbackBlocked" type="button" @click="resume()">Play sound</button>
      <button type="button" @click="leave()">Leave</button>
    </div>

    <section class="stage">
      <figure v-if="view.slides" class="slides">
        <MediaTrack :track="view.slides" />
      </figure>
      <div class="cameras">
        <PresenterTile v-for="p in view.presenters" :key="p.identity" :participant="p" :version="version" />
        <p v-if="view.presenters.length === 0" class="wait">The presenters have not joined yet.</p>
      </div>
    </section>

    <section class="qa" aria-label="Questions">
      <h2>Questions</h2>
      <ol id="on-stage">
        <!-- {{ }} renders text, never HTML: a question cannot inject markup. -->
        <li v-for="q in ranked" :key="q.key">
          <b>{{ q.asker }}:</b> {{ q.text }} <span class="votes">{{ q.votes }} ▲</span>
          <button v-if="role === 'attendee'" type="button" @click="upvote(q.key)">Upvote</button>
        </li>
      </ol>
      <form v-if="role === 'attendee'" id="ask" @submit.prevent="ask">
        <input v-model="question" :maxlength="MAX_QUESTION" placeholder="Ask the presenters a question" aria-label="Question" :disabled="!view.canSend" />
        <button :disabled="!view.canSend || !question.trim()">Ask</button>
      </form>
      <template v-if="role === 'presenter'">
        <h3>Waiting for approval</h3>
        <ul id="incoming">
          <li v-for="q in incoming" :key="q.key">
            <b>{{ q.asker }}:</b> {{ q.text }}
            <button type="button" @click="approve(q)">Approve</button>
            <button type="button" @click="dismiss(q.key)">Dismiss</button>
          </li>
          <li v-if="incoming.length === 0" class="wait">No questions yet.</li>
        </ul>
        <AttendanceReport />
      </template>
    </section>
  </main>
</template>
