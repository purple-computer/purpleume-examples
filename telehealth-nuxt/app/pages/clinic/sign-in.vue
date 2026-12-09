<script setup lang="ts">
// The clinician's sign-in: one passcode, in place of your clinicians' accounts.
const passcode = ref('');
const error = ref('');

async function signIn() {
  error.value = '';
  try {
    await $fetch('/api/clinic/session', { method: 'POST', body: { passcode: passcode.value } });
    await navigateTo('/clinic');
  } catch (err) {
    error.value = (err as { data?: { error?: string } }).data?.error ?? String(err);
  }
}
</script>

<template>
  <form @submit.prevent="signIn">
    <label>Clinician passcode <input id="passcode" v-model="passcode" type="password" required autocomplete="current-password" /></label>
    <button id="sign-in">Sign in</button>
  </form>
  <p v-if="error" role="alert" class="error">{{ error }}</p>
</template>
