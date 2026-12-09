<script setup lang="ts">
import type { NuxtError } from '#app';

defineProps<{ error: NuxtError }>();
</script>

<template>
  <main>
    <h1>{{ error.statusCode === 404 ? 'Not found' : 'Something went wrong' }}</h1>
    <p>{{ error.statusMessage }}</p>
    <p><a href="/">Start page</a></p>
  </main>
</template>
