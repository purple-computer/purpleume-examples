<script setup lang="ts">
// /call/<room>. The page itself renders on the server; CallRoom is a .client
// component, so Nuxt renders it in the browser only and the server never
// imports the SDK.
const route = useRoute();
const room = computed(() => String(route.params.room ?? '').toLowerCase());
const name = useState('display-name', () => '');

// A reload or a shared link arrives without a name: back to the form.
if (!name.value) await navigateTo({ path: '/', query: { room: room.value } });
</script>

<template>
  <CallRoom v-if="name" :room="room" :name="name" />
</template>
