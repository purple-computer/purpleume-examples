<script setup lang="ts">
// A room: the topic is rendered on the server, the audio part
// (AudioRoom.client.vue) in the browser only.
const route = useRoute();
const id = String(route.params.id);
const { data: room, error, refresh } = await useFetch(`/api/rooms/${id}`);
useHead({ title: () => room.value?.topic ?? 'Room' });
</script>

<template>
  <p v-if="error" role="alert">This room is not open any more. <NuxtLink to="/">Back to the rooms</NuxtLink></p>
  <template v-else-if="room">
    <h1>{{ room.topic }}</h1>
    <p class="note">Hosted by {{ room.hostName }}</p>
    <NameForm v-if="!room.me" @done="refresh()" />
    <ClientOnly v-else>
      <AudioRoom :room-id="room.id" :host-identity="room.host" />
      <template #fallback><p>Loading the room...</p></template>
    </ClientOnly>
  </template>
</template>
