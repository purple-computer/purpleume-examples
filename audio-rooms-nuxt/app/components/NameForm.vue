<script setup lang="ts">
// A stand-in for your sign-in: the name people see in the rooms.
const emit = defineEmits<{ done: [name: string] }>();
const name = ref('');
const error = ref('');

async function save() {
  const res = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name.value }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return void (error.value = body.error ?? `The server answered ${res.status}.`);
  emit('done', body.name);
}
</script>

<template>
  <form class="row" @submit.prevent="save">
    <label>Your name <input id="name" v-model="name" maxlength="40" required></label>
    <button id="save-name" type="submit">Continue</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
