<script setup lang="ts">
// The rooms list, rendered on the server: useFetch runs during server
// rendering, so the first paint already shows the topics and speakers.
const { data: rooms, refresh } = await useFetch('/api/rooms', { default: () => [] });
const { data: me, refresh: refreshMe } = await useFetch('/api/session', { default: () => ({ name: null as string | null }) });

const topic = ref('');
const error = ref('');

async function create() {
  const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: topic.value }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return void (error.value = body.error ?? `The server answered ${res.status}.`);
  await navigateTo(`/rooms/${body.id}`);
}

// The list changes while the page is open.
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => void refresh(), 10_000)));
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <h1>Live audio rooms</h1>
  <NameForm v-if="!me.name" @done="refreshMe()" />
  <form v-else class="row" @submit.prevent="create">
    <span>Hello, {{ me.name }}.</span>
    <label>Topic <input id="topic" v-model="topic" maxlength="80" required></label>
    <button id="create" type="submit">Open a room</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>

  <h2>Open rooms</h2>
  <ul v-if="rooms.length" class="rooms">
    <li v-for="r in rooms" :key="r.id">
      <NuxtLink :to="`/rooms/${r.id}`">{{ r.topic }}</NuxtLink>
      <span class="note"> with {{ r.speakers.join(', ') }}</span>
    </li>
  </ul>
  <p v-else class="note">No rooms are open. Open one.</p>
</template>
