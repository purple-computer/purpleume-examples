<script setup lang="ts">
// The fan's page: redeem a ticket, wait in the queue, and talk when it is
// your turn. Each poll of /api/turn also moves the event on.
import { describeError } from '~/utils/errors';
import type { Turn } from '~/utils/types';

const route = useRoute();
const turn = ref<Turn | null>(null);
const needTicket = ref(false);
const offset = ref(0);
const note = ref('');
// A ticket link: /?code=... The code is not a token; the server checks it.
const code = ref(typeof route.query.code === 'string' ? route.query.code : '');
const name = ref('');
const error = ref('');

async function refresh(): Promise<void> {
  try {
    const t = await $fetch<Turn>('/api/turn', { timeout: 10_000 });
    offset.value = t.now - Date.now();
    turn.value = t;
    needTicket.value = false;
  } catch (err) {
    if ((err as { status?: number }).status === 401) needTicket.value = true;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void refresh();
  timer = setInterval(() => void refresh(), 2000);
});
onBeforeUnmount(() => clearInterval(timer));

async function submit(): Promise<void> {
  try {
    await $fetch('/api/redeem', { method: 'POST', body: { code: code.value, name: name.value } });
    error.value = '';
    await navigateTo('/', { replace: true });
    await refresh();
  } catch (err) {
    error.value = describeError(err);
  }
}

/** The call ended: the server ended the turn, or the connection failed. */
function ended(why: string): void {
  note.value = why;
  void refresh();
}
</script>

<template>
  <h1>Meet and greet</h1>
  <p v-if="note" role="alert">{{ note }}</p>
  <form v-if="needTicket || turn?.status === 'unused'" id="redeem" @submit.prevent="submit">
    <p v-if="turn?.status === 'unused'">You were called but did not join in time. Your ticket is still good: queue again when you are ready.</p>
    <label>Ticket code <input v-model="code" name="code" required size="38" /></label>
    <label>Your name <input v-model="name" name="name" maxlength="30" required /></label>
    <button>Join the queue</button>
    <span v-if="error" role="alert">{{ error }}</span>
  </form>
  <p v-else-if="!turn" role="status">Loading...</p>
  <p v-else-if="turn.status === 'queued'" id="waiting" role="status">
    Hello {{ turn.name }}. You are number {{ turn.position }} in the queue; each turn is {{ turn.turnSeconds }} seconds. Keep this page open: your camera
    turns on when it is your turn.
  </p>
  <p v-else-if="turn.status === 'used'" id="thanks" role="status">Thank you for coming, {{ turn.name }}!</p>
  <!-- called or live: it is this fan's turn. -->
  <FanCall v-else :polled-ends-at="turn.endsAt" :offset="offset" @ended="ended" />
</template>
