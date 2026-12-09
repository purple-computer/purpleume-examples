<script setup lang="ts">
// One side of the call: the video, the sound (of the other person only) and
// a caption. purpleUMe blurs or blacks out flagged video by itself (see the
// README); the caption only says so.
import type { Participant } from '@purpleume/rtc';

const props = defineProps<{ participant: Participant | undefined; label: string; version: number }>();

const camera = computed(() => (props.version >= 0 ? props.participant?.getPublication('camera') : undefined));
const microphone = computed(() => (props.version >= 0 ? props.participant?.getPublication('microphone') : undefined));
const flagged = computed(() => camera.value?.moderation === 'flagged');
</script>

<template>
  <figure :data-moderation="camera?.moderation ?? 'none'" :data-local="participant?.isLocal ?? false">
    <MediaTrack v-if="camera?.track && !camera.muted" :track="camera.track" />
    <div v-else class="no-video" />
    <!-- You do not hear yourself. -->
    <MediaTrack v-if="participant && !participant.isLocal && microphone?.track" :track="microphone.track" />
    <figcaption>
      {{ label }}<template v-if="flagged">{{ participant?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation' }}</template>
    </figcaption>
  </figure>
</template>
