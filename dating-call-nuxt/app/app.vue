<script setup lang="ts">
// The demo app around the call screens: a stand-in sign-in (Alex or Sam) and
// the list of matches. The server renders it; Phone.client.vue runs in the
// browser only.
useHead({ title: 'Video call for a dating app', htmlAttrs: { lang: 'en' } });

const { data, refresh } = await useFetch('/api/me');
const choice = ref('alex');

async function signIn(): Promise<void> {
  await $fetch('/api/session', { method: 'POST', body: { user: choice.value } });
  await refresh();
}

async function signOut(): Promise<void> {
  await $fetch('/api/session', { method: 'DELETE' });
  await refresh();
}
</script>

<template>
  <main>
    <template v-if="data?.user">
      <header>
        <h1>Hi, {{ data.user.name }}</h1>
        <button type="button" @click="signOut()">Sign out</button>
      </header>
      <Phone :matches="data.matches" />
    </template>
    <template v-else>
      <h1>Video call for a dating app</h1>
      <!-- Stands in for your sign-in. Open a second browser window and sign in as the other person. -->
      <form @submit.prevent="signIn()">
        <label>
          Sign in as
          <select v-model="choice" name="user">
            <option value="alex">Alex</option>
            <option value="sam">Sam</option>
          </select>
        </label>
        {{ ' ' }}<button type="submit">Sign in</button>
      </form>
    </template>
  </main>
</template>
