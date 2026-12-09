<script setup lang="ts">
// A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real
// sign-in instead.
import { describeError } from '~/utils/reading';

const emit = defineEmits<{ done: [] }>();
const passcode = ref('');
const error = ref('');

async function submit(): Promise<void> {
  error.value = '';
  try {
    await $fetch('/api/reader/session', { method: 'POST', body: { passcode: passcode.value } });
    emit('done');
  } catch (err) {
    error.value = describeError(err);
  }
}
</script>

<template>
  <form @submit.prevent="submit">
    <label>Passcode <input id="passcode" v-model="passcode" type="password" autocomplete="current-password" /></label>
    <button id="sign-in">Sign in</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
