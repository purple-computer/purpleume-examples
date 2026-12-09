<script setup lang="ts">
// A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real
// sign-in instead.
const emit = defineEmits<{ done: [] }>();
const passcode = ref('');
const error = ref('');

async function signIn() {
  error.value = '';
  try {
    await $fetch('/api/consultant/session', { method: 'POST', body: { passcode: passcode.value } });
    emit('done');
  } catch (err) {
    error.value = errorText(err);
  }
}
</script>

<template>
  <form id="sign-in" @submit.prevent="signIn">
    <label>Passcode <input id="passcode" v-model="passcode" type="password" autocomplete="current-password" /></label>
    {{ ' ' }}<button>Sign in</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
