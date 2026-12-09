<script setup lang="ts">
import type { NuxtError } from '#app';

defineProps<{ error: NuxtError }>();
</script>

<template>
  <main>
    <h1>{{ error.statusCode === 404 ? 'No such interview' : 'Something went wrong' }}</h1>
    <p>{{ error.statusCode === 404 ? 'The link is incomplete, or the interview was made with another store.' : error.statusMessage }}</p>
    <p><a href="/">Video interviews</a></p>
  </main>
</template>
