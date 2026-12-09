<script setup lang="ts">
defineProps<{ name: string; photoUrl?: string }>();
</script>

<template>
  <div class="dc-avatar dc-pulse" aria-hidden="true">
    <img v-if="photoUrl" :src="photoUrl" alt="" />
    <template v-else>{{ name.slice(0, 1).toUpperCase() }}</template>
  </div>
</template>

<style src="./call.css"></style>
