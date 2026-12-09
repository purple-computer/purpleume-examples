<script setup lang="ts">
// Presenters only: who joined and for how long, from the webhooks.
const rows = ref<{ identity: string; name?: string; seconds: number; present: boolean }[] | null>(null);

async function load(e: Event): Promise<void> {
  if (!(e.currentTarget as HTMLDetailsElement).open) return;
  rows.value = (await $fetch<{ attendees: NonNullable<typeof rows.value> }>('/api/attendance').catch(() => ({ attendees: [] }))).attendees;
}
</script>

<template>
  <details id="attendance" @toggle="load">
    <summary>Attendance (from webhooks)</summary>
    <p v-if="rows && rows.length === 0">Nothing yet. Set up the webhook endpoint (see the README).</p>
    <ul v-if="rows && rows.length > 0">
      <li v-for="r in rows" :key="r.identity">{{ r.name ?? r.identity }}: {{ Math.round(r.seconds / 60) }} min{{ r.present ? ', here now' : '' }}</li>
    </ul>
  </details>
</template>
