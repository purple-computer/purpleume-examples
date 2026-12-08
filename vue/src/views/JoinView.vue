<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { saveName, savedName } from '../profile.ts';

const route = useRoute();
const router = useRouter();
const room = ref(typeof route.query.room === 'string' ? route.query.room : 'lobby');
const name = ref(savedName());
const message = typeof route.query.left === 'string' ? `Left the room: ${route.query.left}` : '';

function join() {
  saveName(name.value.trim());
  void router.push({ name: 'call', params: { room: room.value.trim().toLowerCase() } });
}
</script>

<template>
  <form @submit.prevent="join">
    <label>Room <input id="room" v-model="room" required pattern="[a-z0-9][a-z0-9\-]{2,39}" autocomplete="off" /></label>
    <label>Your name <input id="name" v-model="name" required maxlength="40" autocomplete="nickname" /></label>
    <button id="join">Join</button>
  </form>
  <p class="status">{{ message }}</p>
</template>
