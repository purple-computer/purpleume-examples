<script setup lang="ts">
// The consultant's page: sign-in, publishing slots, the bookings. The
// session check runs during server rendering too, with the browser's cookie.
const { data, error, refresh } = await useFetch<{ signedIn: boolean }>('/api/consultant/session');

async function signOut() {
  await $fetch('/api/consultant/session', { method: 'DELETE' });
  await refresh();
}
</script>

<template>
  <h1>Consultant</h1>
  <p v-if="error" role="alert">{{ errorText(error) }}</p>
  <ConsultantSignIn v-if="data?.signedIn === false" @done="refresh()" />
  <template v-if="data?.signedIn">
    <ConsultantSlots />
    <p class="footer"><button id="sign-out" type="button" @click="signOut">Sign out</button></p>
  </template>
</template>
