<script setup lang="ts">
// The talent's and the staff's controls. The page polls too: each poll of
// /api/host/state moves the event on.
import { describeError } from '~/utils/errors';
import type { HostState, TicketRow } from '~/utils/types';

const live = ref(false);
const state = ref<HostState>({ current: null, queued: [], paused: false, now: Date.now() });
const offset = ref(0);
const tickets = ref<TicketRow[]>([]);
const error = ref('');
const count = ref(3);
const turnSeconds = ref(60);

async function refresh(): Promise<void> {
  try {
    const s = await $fetch<HostState>('/api/host/state', { timeout: 10_000 });
    offset.value = s.now - Date.now();
    state.value = s;
  } catch {
    // The next poll tries again.
  }
}
async function loadTickets(): Promise<void> {
  tickets.value = (await $fetch<{ tickets: TicketRow[] }>('/api/host/tickets', { timeout: 10_000 })).tickets;
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void refresh();
  void loadTickets().catch(() => {});
  timer = setInterval(() => void refresh(), 2000);
});
onBeforeUnmount(() => clearInterval(timer));

async function act(path: string, body: Record<string, unknown>): Promise<void> {
  try {
    await $fetch(path, { method: 'POST', body });
    error.value = '';
  } catch (err) {
    error.value = describeError(err);
  }
  await refresh();
  await loadTickets().catch(() => {});
}

function left(why: string): void {
  live.value = false;
  if (why) error.value = why;
}
</script>

<template>
  <TalentRoom v-if="live" :current="state.current" :offset="offset" @left="left" />
  <p v-else class="controls"><button id="start" @click="live = true">Start the event</button></p>
  <p v-if="error" role="alert">{{ error }}</p>
  <h2>Staff</h2>
  <p id="staff" class="controls">
    <span>Now: {{ state.current ? `${state.current.name} (${state.current.status})` : 'nobody' }}</span>
    <button v-if="state.current" @click="act('/api/host/control', { action: 'end' })">End this turn now</button>
    <button @click="act('/api/host/control', { action: state.paused ? 'resume' : 'pause' })">{{ state.paused ? 'Resume the queue' : 'Pause the queue' }}</button>
  </p>
  <p>
    Queue ({{ state.queued.length }}):
    <template v-if="state.queued.length">{{ state.queued.map((f) => f.name).join(', ') }}</template>
    <span v-else class="muted">empty</span>
  </p>
  <form id="issue" @submit.prevent="act('/api/host/tickets', { count, turnSeconds })">
    <label>Tickets <input v-model.number="count" name="count" type="number" min="1" max="50" /></label>
    <label>Seconds per turn <input v-model.number="turnSeconds" name="turnSeconds" type="number" min="15" max="600" /></label>
    <button>Issue tickets</button>
  </form>
  <ul id="tickets" class="list">
    <li v-for="t in tickets" :key="t.id" :data-status="t.status">
      <span class="link">{{ t.link }}</span>
      <span>{{ t.status }}{{ t.name ? `, ${t.name}` : '' }}</span>
    </li>
  </ul>
</template>
