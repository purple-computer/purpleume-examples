<script setup lang="ts">
// One participant: their camera in a <video>, their sound in an <audio>.
import type { Track } from '@purpleume/rtc';

import type { Tile } from '~/composables/useLesson';

const props = defineProps<{ tile: Tile }>();
const video = useTemplateRef<HTMLVideoElement>('video');
const audio = useTemplateRef<HTMLAudioElement>('audio');

// attach() when the track or the element appears, detach() the old track
// when it changes or the tile goes away.
function follow(track: () => Track | undefined, el: () => HTMLMediaElement | null) {
  watch(
    [track, el],
    ([t, e], _old, onCleanup) => {
      if (!t || !e) return;
      t.attach(e);
      onCleanup(() => t.detach(e));
    },
    { immediate: true },
  );
}
follow(() => props.tile.camera, () => video.value);
follow(() => props.tile.microphone, () => audio.value);
</script>

<template>
  <figure class="tile" :data-identity="tile.identity" :data-local="tile.isLocal">
    <video v-if="tile.camera" ref="video" playsinline muted />
    <div v-else class="off">Camera off</div>
    <audio v-if="!tile.isLocal" ref="audio" hidden />
    <span class="name">{{ tile.name }}{{ tile.isLocal ? ' (you)' : '' }} · {{ tile.role }}</span>
  </figure>
</template>
