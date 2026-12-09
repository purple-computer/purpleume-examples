<script setup lang="ts">
import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = defineProps<{ participant: LocalParticipant | RemoteParticipant; version: number }>();

const view = computed(() => {
  void props.version;
  const p = props.participant;
  const camera = p.getPublication('camera');
  return {
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : p.getPublication('microphone')?.track,
    label: p.isLocal ? `${p.name} (you)` : p.name,
  };
});
</script>

<template>
  <figure :data-identity="participant.identity">
    <MediaTrack v-if="view.video" :track="view.video" />
    <div v-else class="no-video" />
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <figcaption>{{ view.label }}</figcaption>
  </figure>
</template>
