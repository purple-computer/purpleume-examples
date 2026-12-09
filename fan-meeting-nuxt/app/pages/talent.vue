<script setup lang="ts">
// The talent's page: stay in the room, and the staff controls under it.
import { describeError } from '~/utils/errors';

const { data, refresh } = await useFetch<{ signedIn: boolean }>('/api/host', { key: 'host' });
const passcode = ref('');
const error = ref('');

async function signIn(): Promise<void> {
  try {
    await $fetch('/api/host', { method: 'POST', body: { passcode: passcode.value } });
    error.value = '';
    await refresh();
  } catch (err) {
    error.value = describeError(err);
  }
}
</script>

<template>
  <h1>Meet and greet: talent</h1>
  <TalentConsole v-if="data?.signedIn" />
  <form v-else id="sign-in" @submit.prevent="signIn">
    <label>Passcode <input v-model="passcode" name="passcode" type="password" required /></label>
    <button>Sign in</button>
    <span v-if="error" role="alert">{{ error }}</span>
  </form>
</template>
