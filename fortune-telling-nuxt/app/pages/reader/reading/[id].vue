<script setup lang="ts">
// The reader's page for one reading. The server checks the reader's cookie
// on every request this page makes.
const id = String(useRoute().params.id);
</script>

<template>
  <h1>Reading</h1>
  <ReadingCall :reading-id="id" role="reader" />
  <p class="footer"><NuxtLink to="/reader">All readings</NuxtLink></p>
</template>
