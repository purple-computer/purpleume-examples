<script setup lang="ts">
// Creates a meeting link. In your app this is a button for signed-in users;
// here the host passcode stands in for the sign-in.
const passcode = ref('');
const path = ref('');
const note = ref('');
const link = computed(() => (import.meta.client && path.value ? new URL(path.value, location.href).href : path.value));

async function create() {
  note.value = '';
  try {
    path.value = (await $fetch<{ path: string }>('/api/meetings', { method: 'POST', body: { passcode: passcode.value } })).path;
  } catch (err) {
    note.value = describeError(err);
  }
}
</script>

<template>
  <section v-if="path" aria-label="Your meeting">
    <p>Send this link to the people you want in the meeting:</p>
    <p><NuxtLink id="meeting-link" :to="path">{{ link }}</NuxtLink></p>
    <p><NuxtLink class="button" :to="path">Open the meeting</NuxtLink></p>
  </section>
  <form v-else aria-label="New meeting" @submit.prevent="create">
    <label>Host passcode <input id="passcode" v-model="passcode" type="password" required /></label>
    <button id="create">New meeting</button>
  </form>
  <p v-if="note" role="alert">{{ note }}</p>
</template>
