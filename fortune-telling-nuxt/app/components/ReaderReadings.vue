<script setup lang="ts">
// "Available" and the readings, refreshed every 5 seconds in the browser.
import type { ReaderListItem } from '~~/server/lib/views';

const readings = ref<ReaderListItem[]>([]);
const available = ref(false);

async function load(): Promise<void> {
  const body = await $fetch<{ readings: ReaderListItem[] }>('/api/reader/readings').catch(() => null);
  if (body) readings.value = body.readings;
}

const send = (on: boolean) => $fetch('/api/reader/availability', { method: 'POST', body: { available: on } }).catch(() => undefined);

// While "Available" is on, the page tells the server every 10 seconds.
// Closing the page stops it, and the server counts the reader as away 30
// seconds later.
let list: ReturnType<typeof setInterval> | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  list = setInterval(() => void load(), 5000);
});
watch(available, (on) => {
  clearInterval(heartbeat);
  void send(on);
  if (on) heartbeat = setInterval(() => void send(true), 10_000);
});
onBeforeUnmount(() => {
  clearInterval(list);
  clearInterval(heartbeat);
});

const waiting = computed(() => readings.value.filter((r) => r.status === 'authorized' && !r.ended));
const done = computed(() => readings.value.filter((r) => !(r.status === 'authorized' && !r.ended)));
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <p>
    <label><input id="available" v-model="available" type="checkbox" /> Available for new readings</label>
  </p>
  <h2>Paid and waiting</h2>
  <p v-if="waiting.length === 0">Nobody is waiting.</p>
  <ul class="slots" data-list="waiting">
    <li v-for="r in waiting" :key="r.id">
      {{ r.clientName }}, up to {{ r.maxMinutes }} minutes, since {{ time(r.createdAt) }}
      <NuxtLink :to="`/reader/reading/${r.id}`">Open</NuxtLink>
    </li>
  </ul>
  <h2>Earlier</h2>
  <p v-if="done.length === 0">None yet.</p>
  <ul class="slots" data-list="done">
    <li v-for="r in done" :key="r.id">
      {{ r.clientName }}: {{ r.status === 'charged' ? `${r.billedMinutes} min charged` : r.status === 'released' ? 'nothing charged' : 'ending' }}
      <NuxtLink :to="`/reader/reading/${r.id}`">Open</NuxtLink>
    </li>
  </ul>
</template>
