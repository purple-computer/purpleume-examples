<script setup lang="ts">
// One track in a <video> or an <audio> element.
import type { Track } from '@purpleume/rtc';

const props = defineProps<{ track: Track; mirror?: boolean }>();
const element = useTemplateRef<HTMLVideoElement & HTMLAudioElement>('element');

// attach() plays the track in the element; detach() before it goes away.
watch(
  [() => props.track, element],
  ([track, el], _old, onCleanup) => {
    if (!el) return;
    track.attach(el);
    onCleanup(() => track.detach(el));
  },
  { immediate: true },
);
</script>

<template>
  <video v-if="track.kind === 'video'" ref="element" playsinline muted :class="{ mirror }" :data-source="track.source" />
  <audio v-else ref="element" />
</template>
