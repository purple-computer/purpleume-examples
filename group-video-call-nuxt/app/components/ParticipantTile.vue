<script setup lang="ts">
// One participant: their camera (or initials), name, connection and sound.
import type { Tile } from '~/composables/useMeeting';

const props = defineProps<{ tile: Tile; speaking: boolean }>();

const initials = computed(() =>
  props.tile.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join(''),
);
</script>

<template>
  <figure class="tile" :class="{ speaking }" :data-identity="tile.identity" :data-speaking="speaking || undefined">
    <MediaTrack v-if="tile.camera" :track="tile.camera" :mirror="tile.isLocal" />
    <div v-else class="off">{{ initials }}</div>
    <!-- Your own sound is not played back to you. -->
    <MediaTrack v-if="!tile.isLocal && tile.microphone" :track="tile.microphone" />
    <figcaption>
      <span class="quality" :data-quality="tile.quality" :title="`Connection: ${tile.quality}`" />
      {{ tile.isLocal ? `${tile.name} (you)` : tile.name }}{{ tile.micMuted ? ' (muted)' : '' }}
    </figcaption>
  </figure>
</template>
