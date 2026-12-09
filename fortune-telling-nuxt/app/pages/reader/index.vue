<script setup lang="ts">
// The reader's page: sign-in, "Available", the clients who paid and are
// waiting. useFetch passes the browser's cookie on during server rendering,
// so the page arrives already signed in or not.
import { describeError } from '~/utils/reading';

const { data: session, error } = await useFetch<{ signedIn: boolean }>('/api/reader/session');
const signedIn = computed(() => session.value?.signedIn === true);

async function signOut(): Promise<void> {
  await $fetch('/api/reader/availability', { method: 'POST', body: { available: false } }).catch(() => undefined);
  await $fetch('/api/reader/session', { method: 'DELETE' });
  session.value = { signedIn: false };
}
</script>

<template>
  <h1>Reader</h1>
  <p v-if="error" role="alert">{{ describeError(error) }}</p>
  <template v-else-if="session">
    <ReaderSignIn v-if="!signedIn" @done="session = { signedIn: true }" />
    <template v-else>
      <ReaderReadings />
      <p class="footer"><button id="sign-out" @click="signOut()">Sign out</button></p>
    </template>
  </template>
</template>
