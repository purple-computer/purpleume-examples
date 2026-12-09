<script setup lang="ts">
// The talent large, the fan beside, and the sound of the other person.
import type { Tile } from '~/composables/useBoothRoom';

defineProps<{ tiles: Tile[] }>();
</script>

<template>
  <div class="tiles">
    <figure v-for="t in tiles" :key="t.identity" :data-identity="t.identity">
      <MediaTrack v-if="t.camera" :track="t.camera" />
      <div v-else class="off">Camera off</div>
      <MediaTrack v-if="t.microphone && !t.isLocal" :track="t.microphone" />
      <figcaption>{{ t.isLocal ? `${t.name} (you)` : t.name }}</figcaption>
    </figure>
  </div>
</template>
