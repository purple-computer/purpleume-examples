<script setup lang="ts">
// One participant's camera (or screen share), with their microphone when they
// are not you.
import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

// `version` changes whenever the room has something new to show: the
// participant object itself changes in place.
const props = withDefaults(
  defineProps<{
    participant: LocalParticipant | RemoteParticipant | undefined;
    label: string;
    version: number;
    source?: 'camera' | 'screen';
    withAudio?: boolean;
  }>(),
  { source: 'camera', withAudio: true },
);

const view = computed(() => {
  void props.version;
  const p = props.participant;
  const video = p?.getPublication(props.source);
  const microphone = p?.getPublication('microphone');
  // Your own microphone tells whether the server muted it.
  const mutedByServer = p?.isLocal === true && p.getPublication('microphone')?.mutedByServer === true;
  let caption = props.label;
  if (mutedByServer) caption += ' (muted by the teacher)';
  else if (microphone?.muted) caption += ' (muted)';
  // purpleUMe blurs or blacks out flagged video by itself (see the README).
  // These are only the words next to it.
  if (video?.moderation === 'flagged') caption += p?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
  return {
    video: video?.track && !video.muted ? video.track : undefined,
    // You do not hear yourself.
    audio: props.withAudio && p && !p.isLocal ? microphone?.track : undefined,
    caption,
  };
});
</script>

<template>
  <figure :data-source="source" :data-identity="participant?.identity">
    <MediaTrack v-if="view.video" :track="view.video" />
    <div v-else class="no-video" />
    <MediaTrack v-if="view.audio" :track="view.audio" />
    <figcaption>{{ view.caption }}</figcaption>
  </figure>
</template>
