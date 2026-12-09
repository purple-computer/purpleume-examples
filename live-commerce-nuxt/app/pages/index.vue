<script setup lang="ts">
// The join form, rendered on the server. Once the server has set the session
// cookie, the client-only LiveShow component joins the room.
import { describeError } from '~/utils/errors';

const me = ref<{ role: 'host' | 'viewer'; name: string } | null>(null);
const name = ref('');
const passcode = ref('');
const error = ref('');

async function join() {
  error.value = '';
  try {
    me.value = await $fetch('/api/join', { method: 'POST', body: { name: name.value, passcode: passcode.value } });
  } catch (err) {
    error.value = describeError(err);
  }
}
</script>

<template>
  <LiveShow v-if="me" :role="me.role" :name="me.name" />
  <div v-else>
    <form class="join" @submit.prevent="join">
      <label>Your name <input id="name" v-model="name" required maxlength="40" autocomplete="name" /></label>
      <label>Host passcode <input id="passcode" v-model="passcode" type="password" placeholder="leave empty to watch" /></label>
      <button id="join">Join</button>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
