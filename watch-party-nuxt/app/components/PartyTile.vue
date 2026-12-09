<script setup lang="ts">
import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = defineProps<{ participant: LocalParticipant | RemoteParticipant; version: number }>();

const view = computed(() => {
  void props.version;
  const p = props.participant;
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const name = p.name ?? p.identity;
  return {
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : microphone?.track,
    label: `${p.isLocal ? `${name} (you)` : name}${microphone?.muted ? ' · muted' : ''}`,
    initial: name.slice(0, 1),
  };
});
</script>

<template>
  <figure class="tile" :data-identity="participant.identity">
    <MediaTrack v-if="view.video" :track="view.video" />
    <div v-else class="off">{{ view.initial }}</div>
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <figcaption>{{ view.label }}</figcaption>
  </figure>
</template>
