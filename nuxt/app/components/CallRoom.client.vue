<script setup lang="ts">
// Browser only (the .client suffix): this component and the SDK it imports
// through useCall never run during server rendering.
const props = defineProps<{ room: string; name: string }>();
const { tiles, status, error, leftReason, micMuted, cameraOff, join, toggleMicrophone, toggleCamera, leave } = useCall(props.room, props.name);

onMounted(() => void join());

async function leaveAndGoBack() {
  await leave();
  await navigateTo({ path: '/', query: { room: props.room } });
}
</script>

<template>
  <div v-if="status !== 'disconnected'" class="controls">
    <button id="mute" type="button" :disabled="status !== 'connected'" @click="toggleMicrophone">{{ micMuted ? 'Unmute' : 'Mute' }}</button>
    <button id="camera" type="button" :disabled="status !== 'connected'" @click="toggleCamera">{{ cameraOff ? 'Camera on' : 'Camera off' }}</button>
    <button id="leave" type="button" class="secondary" @click="leaveAndGoBack">Leave</button>
  </div>
  <p v-if="status === 'reconnecting'" class="banner">Reconnecting...</p>
  <p id="status" class="status">
    <template v-if="status === 'connecting'">Connecting to {{ room }}...</template>
    <template v-else-if="status === 'connected'">In room {{ room }}</template>
    <template v-else-if="status === 'disconnected'">
      Left the room{{ leftReason ? `: ${leftReason}` : '' }}.
      <NuxtLink :to="{ path: '/', query: { room } }">Join again</NuxtLink>
    </template>
  </p>
  <p v-if="error" class="error">{{ error }}</p>
  <div class="grid">
    <ParticipantTile v-for="tile in tiles" :key="tile.identity" :tile="tile" />
  </div>
</template>
