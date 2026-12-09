<script setup lang="ts">
import type { NuxtError } from '#app';

defineProps<{ error: NuxtError }>();
</script>

<template>
  <main>
    <h1>{{ error.statusCode === 404 ? 'No such meeting' : 'Something went wrong' }}</h1>
    <p>{{ error.statusCode === 404 ? 'The link is incomplete, or it was made with another API key.' : error.statusMessage }}</p>
    <p><a href="/">Meetings</a></p>
  </main>
</template>
