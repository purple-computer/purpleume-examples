<script setup lang="ts">
useHead({ titleTemplate: (title) => (title ? `${title} - Audio rooms` : 'Audio rooms'), htmlAttrs: { lang: 'en' } });
</script>

<template>
  <main>
    <p class="brand"><NuxtLink to="/">Audio rooms</NuxtLink></p>
    <NuxtPage />
  </main>
</template>
