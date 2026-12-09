<script setup lang="ts">
// The join form, then the webinar. /api/join puts the role in a signed cookie;
// the token route reads it from there.
import type { Role } from '../shared/roles';

useHead({ title: 'Webinar', htmlAttrs: { lang: 'en' } });

const me = ref<{ role: Role; name: string } | null>(null);
const name = ref('');
const passcode = ref('');
const error = ref('');

async function join(): Promise<void> {
  error.value = '';
  try {
    me.value = await $fetch<{ role: Role; name: string }>('/api/join', { method: 'POST', body: { name: name.value, passcode: passcode.value } });
  } catch (err) {
    error.value = (err as { data?: { error?: string } }).data?.error ?? String(err);
  }
}
</script>

<template>
  <!-- Webinar.client.vue runs in the browser only: it uses the camera. -->
  <Webinar v-if="me" :role="me.role" :name="me.name" />
  <main v-else>
    <h1>Webinar</h1>
    <form class="join" @submit.prevent="join">
      <label>
        Your name <input id="name" v-model="name" required maxlength="40" autocomplete="name" />
      </label>
      <label>
        Presenter passcode <input id="passcode" v-model="passcode" type="password" placeholder="leave empty to attend" />
      </label>
      <button id="join">Join</button>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
  </main>
</template>
