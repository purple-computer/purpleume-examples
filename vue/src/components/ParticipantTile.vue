<script setup lang="ts">
// One participant: their camera in a <video>, their sound in an <audio>.
// The tracks come in as props; the template refs are the elements they render into.
import type { Track } from '@purpleume/rtc';
import { onBeforeUnmount, useTemplateRef, watch } from 'vue';

import type { Tile } from '../composables/useRoom.ts';

const props = defineProps<{ tile: Tile }>();
const video = useTemplateRef<HTMLVideoElement>('video');
const audio = useTemplateRef<HTMLAudioElement>('audio');

// Attach when the track or the element appears, detach the old track when it
// changes. A camera published after joining is picked up here too.
function follow(track: () => Track | undefined, el: () => HTMLMediaElement | null) {
  watch([track, el], ([t, e], old) => {
    const [oldTrack, oldEl] = old ?? [];
    if (oldTrack && oldEl && (oldTrack !== t || oldEl !== e)) oldTrack.detach(oldEl);
    if (t && e) t.attach(e);
  }, { immediate: true });
}
follow(() => props.tile.camera, () => video.value);
follow(() => props.tile.microphone, () => audio.value);

onBeforeUnmount(() => {
  if (video.value) props.tile.camera?.detach(video.value);
  if (audio.value) props.tile.microphone?.detach(audio.value);
});
</script>

<template>
  <div class="tile" :class="{ muted: tile.micMuted }" :data-identity="tile.identity">
    <video ref="video" />
    <audio v-if="!tile.isLocal" ref="audio" hidden />
    <span class="name">{{ tile.name }}</span>
  </div>
</template>
