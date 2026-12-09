<script setup lang="ts">
import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = defineProps<{ participant: LocalParticipant | RemoteParticipant | undefined; label: string; version: number }>();

const view = computed(() => {
  void props.version;
  const camera = props.participant?.getPublication('camera');
  const microphone = props.participant?.getPublication('microphone');
  return {
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: props.participant && !props.participant.isLocal ? microphone?.track : undefined,
    // purpleUMe blurs or blacks out flagged video by itself (see the README).
    // These are only the words next to it.
    flagged: camera?.moderation === 'flagged',
    moderation: camera?.moderation ?? 'none',
  };
});
</script>

<template>
  <figure :data-identity="participant?.identity" :data-moderation="view.moderation">
    <MediaTrack v-if="view.video" :track="view.video" />
    <div v-else class="no-video" />
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <figcaption>
      {{ label }}<template v-if="view.flagged">{{ participant?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation' }}</template>
    </figcaption>
  </figure>
</template>
