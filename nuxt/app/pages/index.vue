<script setup lang="ts">
// The join form. Rendered on the server like any Nuxt page: it has nothing
// to do with the SDK.
const route = useRoute();
const room = ref(typeof route.query.room === 'string' ? route.query.room : 'lobby');
const name = useState('display-name', () => '');

async function join() {
  name.value = name.value.trim();
  await navigateTo({ path: `/call/${room.value.trim().toLowerCase()}` });
}
</script>

<template>
  <form @submit.prevent="join">
    <label>Room <input id="room" v-model="room" required pattern="[a-z0-9][a-z0-9\-]{2,39}" autocomplete="off" /></label>
    <label>Your name <input id="name" v-model="name" required maxlength="40" autocomplete="nickname" /></label>
    <button id="join">Join</button>
  </form>
</template>
