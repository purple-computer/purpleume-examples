<script setup lang="ts">
// One person on stage: their camera, their sound, and what moderation is
// doing to their video.
import type { Room } from '@purpleume/rtc';

import { concealedLabel, type Person } from '~/composables/stage-view';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = defineProps<{ room: Room; participant: Person; version: number }>();

const view = computed(() => {
  void props.version;
  const p = props.participant;
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  return {
    name: p.isLocal ? 'You' : (p.name ?? p.identity),
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : microphone?.track,
    label: concealedLabel(props.room, camera),
    // Your own video was meant to be moderated and is not (the region offers
    // none, or the project keeps frames in the region). Worth telling.
    unmoderated: p.isLocal ? p.unmoderatedReason : undefined,
  };
});
</script>

<template>
  <figure :data-identity="participant.identity">
    <MediaTrack v-if="view.video" :track="view.video" />
    <div v-else class="no-video" />
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <figcaption>
      {{ view.name }}
      <span v-if="view.label" class="concealed"> - {{ participant.isLocal ? `your video is ${view.label}` : view.label }}</span>
      <span v-if="view.unmoderated" class="note"> - your video is not moderated ({{ view.unmoderated }})</span>
    </figcaption>
  </figure>
</template>
