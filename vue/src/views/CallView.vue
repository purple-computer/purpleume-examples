<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';

import ParticipantTile from '../components/ParticipantTile.vue';
import { useRoom } from '../composables/useRoom.ts';
import { savedName } from '../profile.ts';

const props = defineProps<{ room: string }>();
const router = useRouter();
const name = savedName();

const { tiles, status, error, leftReason, micMuted, cameraOff, join, toggleMicrophone, toggleCamera, leave } = useRoom(props.room, name);

onMounted(() => {
  // A reload of /call/<room> without a name goes back to the form.
  if (!name) void router.replace({ name: 'join', query: { room: props.room } });
  else void join();
});

async function leaveAndGoBack() {
  await leave();
  await router.push({ name: 'join', query: { room: props.room } });
}
</script>

<template>
  <div v-if="status !== 'disconnected'" class="controls">
    <button id="mute" type="button" :disabled="status !== 'connected'" @click="toggleMicrophone">{{ micMuted ? 'Unmute' : 'Mute' }}</button>
    <button id="camera" type="button" :disabled="status !== 'connected'" @click="toggleCamera">{{ cameraOff ? 'Camera on' : 'Camera off' }}</button>
    <button id="leave" type="button" class="secondary" @click="leaveAndGoBack">Leave</button>
  </div>
  <p v-if="status === 'reconnecting'" class="banner">Reconnecting...</p>
  <p class="status">
    <template v-if="status === 'connecting'">Connecting to {{ room }}...</template>
    <template v-else-if="status === 'connected'">In room {{ room }}</template>
    <template v-else-if="status === 'disconnected'">
      Left the room{{ leftReason ? `: ${leftReason}` : '' }}.
      <RouterLink :to="{ name: 'join', query: { room } }">Join again</RouterLink>
    </template>
  </p>
  <p v-if="error" class="error">{{ error }}</p>
  <div class="grid">
    <ParticipantTile v-for="tile in tiles" :key="tile.identity" :tile="tile" />
  </div>
</template>
