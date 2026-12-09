<script setup lang="ts">
// One person in the room: their camera, name, and sound (remote only).
import type { Person } from '~/composables/useInterviewRoom';

defineProps<{ person: Person; label: string }>();
</script>

<template>
  <figure class="tile" :data-identity="person.identity">
    <MediaTrack v-if="person.camera" :track="person.camera" :mirror="person.isLocal" />
    <div v-else class="off">Camera off</div>
    <!-- Your own sound is not played back to you. -->
    <MediaTrack v-if="!person.isLocal && person.microphone" :track="person.microphone" />
    <figcaption>
      {{ person.name }} {{ label }}{{ person.micMuted ? ' (muted)' : '' }}
      <slot />
    </figcaption>
  </figure>
</template>
